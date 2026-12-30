import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ACTIVITY_OPTIONS } from "@/lib/dossierForms";
import {
  declaredCrf,
  dossierAge,
  dossierDraftSchema,
  DOSSIER_SCHEMA_VERSION,
  migrateDossierData,
  modernizeDraft,
  normalizeSubmission,
  numberedSteps,
  stepState,
  submissionIssues,
  visibleSteps,
  type DossierDraft,
} from "@/lib/dossierSchema";

const day = new Date("2026-11-05T00:00:00.000Z");

/** A complete adult dossier (fictitious). */
function complete(overrides: Partial<DossierDraft> = {}): DossierDraft {
  return {
    identity: {
      civility: "MME",
      lastName: "Exemple",
      firstName: "Camille",
      birthDate: "1995-04-12",
      birthCity: "Versailles",
      birthDepartment: "78",
      birthCountry: "France",
    },
    contact: {
      street: "1 rue des Exemples",
      postalCode: "78000",
      city: "Versailles",
      country: "France",
      phone: "06 39 98 00 01",
      email: "camille.exemple@exemple.test",
    },
    crf: { alreadyVolunteer: false, hasNivol: false, hasCrfEmail: false },
    profile: { hasLicense: false },
    emergency: {
      lastName: "Exemple",
      firstName: "Dominique",
      relationship: "Sœur",
      phone1: "0639980002",
    },
    consent: { rgpd: true },
    ...overrides,
  };
}

/** What the form asked until version 4. */
const OLD_EMERGENCY = {
  address: "2 rue des Exemples",
  postalCode: "78000",
  city: "Versailles",
  country: "France",
};
const OLD_PROFILE: DossierDraft["profile"] = {
  profession: "Comptable",
  sector: "Services",
  company: "Exemple SA",
  diplomas: [{ code: "PSC", label: "PSC" }],
};
/** What the database gives back: JSON, so no key holding `undefined`. */
const stored = (draft: DossierDraft) => JSON.parse(JSON.stringify(draft)) as unknown;

const fields = (draft: DossierDraft, kinds: string[] = []) =>
  submissionIssues(draft, { day, attachmentKinds: kinds }).map((i) => `${i.section}.${i.field}`);

describe("dossier draft schema", () => {
  it("accepts an empty or partial draft", () => {
    expect(dossierDraftSchema.safeParse({}).success).toBe(true);
    expect(dossierDraftSchema.safeParse({ identity: { firstName: "Camille" } }).success).toBe(true);
  });

  it("checks lengths and list limits only", () => {
    expect(dossierDraftSchema.safeParse({ identity: { lastName: "x".repeat(51) } }).success).toBe(
      false,
    );
    expect(
      dossierDraftSchema.safeParse({
        profile: { skills: Array.from({ length: 5 }, () => ({ label: "Informatique" })) },
      }).success,
    ).toBe(false);
    expect(dossierDraftSchema.safeParse({ profile: { languages: [{ label: "A" }] } }).success).toBe(
      true,
    );
    expect(
      dossierDraftSchema.safeParse({ profile: { diplomas: ["a", "b", "c", "d", "e", "f"] } })
        .success,
    ).toBe(false);
    expect(
      dossierDraftSchema.safeParse({ profile: { licenses: ["A", "B", "C", "D", "BE"] } }).success,
    ).toBe(false);
  });
});

describe("submission rules", () => {
  it("accepts a complete adult dossier", () => {
    expect(fields(complete())).toEqual([]);
  });

  it("lists every missing required field, with its step", () => {
    const issues = submissionIssues({}, { day, attachmentKinds: [] });
    expect(issues.map((i) => i.step)).toContain("identite");
    expect(issues.map((i) => i.step)).toContain("coordonnees");
    expect(issues.map((i) => i.step)).toContain("urgence");
    expect(issues.find((i) => i.field === "rgpd")?.step).toBe("relecture");
  });

  it("refuses a birth date in the future or giving more than 100 years", () => {
    const at = (birthDate: string) =>
      fields(complete({ identity: { ...complete().identity, birthDate } }));
    expect(at("2027-01-01")).toContain("identity.birthDate");
    expect(at("1920-01-01")).toContain("identity.birthDate");
    expect(at("2026-02-30")).toContain("identity.birthDate");
  });

  it("checks phone, e-mail and French postal code formats", () => {
    const c = complete().contact;
    expect(fields(complete({ contact: { ...c, phone: "12" } }))).toContain("contact.phone");
    expect(fields(complete({ contact: { ...c, email: "pas-un-mail" } }))).toContain(
      "contact.email",
    );
    expect(fields(complete({ contact: { ...c, postalCode: "7800" } }))).toContain(
      "contact.postalCode",
    );
    expect(
      fields(complete({ contact: { ...c, postalCode: "1000", country: "Belgique" } })),
    ).toEqual([]);
  });

  it("the work contacts of an older draft, even wrong, neither block nor leave", () => {
    const contact = complete().contact;
    const old = complete({ contact: { ...contact, proPhone: "12", proEmail: "faux" } });
    expect(fields(old)).toEqual([]);
    const sent = normalizeSubmission(old, day).contact;
    expect(Object.keys(sent ?? {}).filter((key) => key.startsWith("pro"))).toEqual([]);
  });

  it("asks for the driving licence, then for its categories after « Oui »", () => {
    const at = (profile: DossierDraft["profile"]) => fields(complete({ profile }));
    expect(at(undefined)).toEqual(["profile.hasLicense"]);
    expect(at({ licenses: ["B"] })).toEqual(["profile.hasLicense"]);
    expect(at({ hasLicense: false, licenses: ["B"] })).toEqual([]);
    expect(at({ hasLicense: true })).toEqual(["profile.licenses"]);
    expect(at({ hasLicense: true, licenses: [] })).toEqual(["profile.licenses"]);
    expect(at({ hasLicense: true, licenses: ["B"] })).toEqual([]);
    const issue = submissionIssues(complete({ profile: {} }), { day, attachmentKinds: [] })[0];
    expect(issue).toMatchObject({ step: "profil", message: "Dis si tu as le permis de conduire." });
  });

  it("a NIVOL never blocks, empty or of a wrong form", () => {
    const at = (nivol: string) => fields(complete({ crf: { alreadyVolunteer: true, nivol } }));
    expect(at("")).toEqual([]);
    expect(at("123")).toEqual([]);
    expect(at("00012345678A")).toEqual([]);
  });

  it("what is no longer asked, even wrong, neither blocks nor leaves", () => {
    const base = complete();
    const old = complete({
      identity: { ...base.identity, usageName: "Usage", secondFirstName: "Lou" },
      contact: { ...base.contact, addressComplement: "Bâtiment B" },
      emergency: {
        ...base.emergency,
        civility: "M",
        ...OLD_EMERGENCY,
        phone2: "12",
        email: "faux",
      },
      profile: { hasLicense: false, licenses: ["B"], ...OLD_PROFILE },
    });
    expect(fields(old)).toEqual([]);
    expect(stored(normalizeSubmission(old, day))).toEqual(
      stored(normalizeSubmission(complete(), day)),
    );
  });

  it("requires the birth department only for a birth in France", () => {
    const id = complete().identity;
    expect(fields(complete({ identity: { ...id, birthDepartment: "" } }))).toContain(
      "identity.birthDepartment",
    );
    expect(
      fields(complete({ identity: { ...id, birthDepartment: "", birthCountry: "Maroc" } })),
    ).toEqual([]);
  });

  it("checks the CRF e-mail", () => {
    expect(
      fields(
        complete({
          crf: {
            alreadyVolunteer: true,
            hasNivol: true,
            nivol: "000 1234 5678 a",
            hasCrfEmail: false,
          },
        }),
      ),
    ).toEqual([]);
    expect(
      fields(
        complete({
          crf: {
            alreadyVolunteer: true,
            hasNivol: false,
            hasCrfEmail: true,
            crfEmail: "a@gmail.com",
          },
        }),
      ),
    ).toContain("crf.crfEmail");
  });

  it("sends without the Croix-Rouge answers", () => {
    expect(fields(complete({ crf: {} }))).toEqual([]);
    expect(fields(complete({ crf: undefined }))).toEqual([]);
    // The e-mail typed must be valid, even without the yes/no answer.
    expect(fields(complete({ crf: { nivol: "123" } }))).toEqual([]);
    expect(fields(complete({ crf: { crfEmail: "a@gmail.com" } }))).toEqual(["crf.crfEmail"]);
    const blankNumber = complete({ crf: { hasNivol: true, nivol: " ", hasCrfEmail: true } });
    expect(fields(blankNumber)).toEqual([]);
    const crf = normalizeSubmission(blankNumber, day).crf;
    expect(crf?.hasNivol).toBeUndefined();
    expect(crf?.nivol).toBeUndefined();
    expect(crf?.hasCrfEmail).toBeUndefined();
  });

  it("no hidden field blocks an old draft", () => {
    const old = complete({
      crf: { hasNivol: false, nivol: "123", hasCrfEmail: false, crfEmail: "a@gmail.com" },
      profile: {
        hasLicense: false,
        skills: [{ label: "Informatique" }],
        languages: [{ label: "Anglais" }],
        diplomas: [
          { label: "BAFA", year: "21" },
          { code: "PSC", label: "PSC", year: "2030" },
        ],
      },
    });
    expect(fields(old)).toEqual([]);
  });

  it("names the parent or guardian in the messages", () => {
    const minor = complete({ identity: { ...complete().identity, birthDate: "2009-06-01" } });
    const messages = (draft: DossierDraft) =>
      submissionIssues(draft, { day, attachmentKinds: [] }).map((i) => i.message);
    expect(messages(minor)).toEqual([
      "Le nom de ton parent ou tuteur est obligatoire.",
      "Le prénom de ton parent ou tuteur est obligatoire.",
      "Le lien avec ton parent ou tuteur est obligatoire.",
      "Le téléphone est obligatoire.",
      "L'e-mail est obligatoire.",
    ]);
    expect(
      messages({
        ...minor,
        guardian: {
          lastName: "Exemple",
          firstName: "Dominique",
          quality: "Mère",
          phone: "0639980003",
          email: "camille.exemple@exemple.test",
        },
      }),
    ).toEqual(["Indique son e-mail, pas le tien."]);
  });

  it("asks a legal guardian under 18, and the parental authorisation under 16", () => {
    const id = complete().identity;
    const seventeen = complete({ identity: { ...id, birthDate: "2009-06-01" } });
    expect(fields(seventeen)).toEqual([
      "guardian.lastName",
      "guardian.firstName",
      "guardian.quality",
      "guardian.phone",
      "guardian.email",
    ]);
    const guardian = {
      lastName: "Exemple",
      firstName: "Dominique",
      quality: "Mère",
      phone: "0639980003",
      email: "dominique.exemple@exemple.test",
    };
    const fifteen = complete({ identity: { ...id, birthDate: "2011-09-01" }, guardian });
    expect(fields(fifteen)).toEqual(["attachments.PARENTAL_AUTH"]);
    expect(fields(fifteen, ["PARENTAL_AUTH"])).toEqual([]);
    // From 16, the authorisation is an option, never compulsory.
    const sixteen = complete({ identity: { ...id, birthDate: "2010-11-05" }, guardian });
    expect(fields(sixteen)).toEqual([]);
  });
});

describe("age and steps", () => {
  it("computes the age on the submission day", () => {
    expect(dossierAge({ identity: { birthDate: "2008-11-05" } }, day)).toBe(18);
    expect(dossierAge({ identity: { birthDate: "2008-11-06" } }, day)).toBe(17);
    expect(dossierAge({}, day)).toBeNull();
  });

  it("shows the parent step to minors only", () => {
    expect(visibleSteps({}, day)).not.toContain("representant");
    expect(visibleSteps({ identity: { birthDate: "2011-01-01" } }, day)).toContain("representant");
  });

  it("numbers four steps for an adult, five under 18, four without a birth date", () => {
    const four = ["identite", "coordonnees", "urgence", "profil"];
    expect(numberedSteps({ identity: { birthDate: "1995-04-12" } }, day)).toEqual(four);
    expect(numberedSteps({}, day)).toEqual(four);
    expect(numberedSteps({ identity: { birthDate: "2008-11-06" } }, day)).toEqual([
      "identite",
      "coordonnees",
      "urgence",
      "representant",
      "profil",
    ]);
  });

  it("parental authorisation is asked in the parent step", () => {
    const born = (birthDate: string) =>
      submissionIssues({ identity: { birthDate } }, { day, attachmentKinds: [] }).filter(
        (i) => i.section === "attachments",
      );
    expect(born("2011-11-04")).toEqual([
      expect.objectContaining({
        step: "representant",
        message: "L'autorisation parentale est obligatoire avant 16 ans.",
      }),
    ]);
    expect(born("2010-11-05")).toEqual([]);
  });

  it("says where each step stands", () => {
    const at = (step: Parameters<typeof stepState>[0], draft: DossierDraft) =>
      stepState(step, draft, submissionIssues(draft, { day, attachmentKinds: [] }));
    expect(at("urgence", {}).state).toBe("empty");
    expect(at("urgence", { emergency: { firstName: " " } }).state).toBe("empty");
    expect(at("urgence", { emergency: { firstName: "Dominique", lastName: "Exemple" } })).toEqual({
      state: "missing",
      missing: 2,
    });
    expect(at("urgence", complete())).toEqual({ state: "done", missing: 0 });
    // An untouched row is not an answer, « Non » is one.
    expect(at("profil", { profile: { skills: [{ label: "", level: "EXPERT" }] } })).toEqual({
      state: "empty",
      missing: 1,
    });
    const profile = { hasLicense: false };
    expect(at("profil", { profile }).state).toBe("done");
    expect(at("profil", { crf: { nivol: "123" }, profile })).toEqual({ state: "done", missing: 0 });
    expect(at("profil", { crf: { crfEmail: "a@exemple.test" }, profile })).toEqual({
      state: "missing",
      missing: 1,
    });
  });
});

describe("the parent of a dossier sent", () => {
  const parent = { lastName: "Exemple", firstName: "Dominique", email: "D@Exemple.test" };
  const sent = (birthDate: string) =>
    normalizeSubmission({ identity: { birthDate }, guardian: parent }, day);

  it("is left out for an adult, from the day of the 18th birthday", () => {
    expect(sent("1995-04-12")).not.toHaveProperty("guardian");
    expect(sent("2008-11-05")).not.toHaveProperty("guardian");
  });

  it("is kept for a minor", () => {
    expect(sent("2008-11-06").guardian).toMatchObject({
      firstName: "Dominique",
      email: "d@exemple.test",
    });
  });
});

describe("schema versions", () => {
  it("maps a version 0 draft (flat fields) and warns about the rest", () => {
    const { data, warnings } = migrateDossierData(
      { firstName: "Camille", lastName: "Exemple", email: "c@exemple.test", etape: 2 },
      0,
    );
    expect(data.identity).toEqual({ firstName: "Camille", lastName: "Exemple" });
    expect(data.contact?.email).toBe("c@exemple.test");
    expect(warnings).toHaveLength(1);
  });

  it("version 1 → 2: a guardian without e-mail is kept, with a warning", () => {
    const { data, warnings } = migrateDossierData(
      { guardian: { lastName: "Exemple", firstName: "Dominique", quality: "Mère" } },
      1,
    );
    expect(data.guardian?.lastName).toBe("Exemple");
    expect(warnings).toEqual(["Version 1 : l'e-mail du représentant légal est à compléter."]);
    expect(migrateDossierData({ guardian: { email: "a@exemple.test" } }, 2).warnings).toEqual([]);
  });

  it("refuses the candidate's own e-mail as the guardian's", () => {
    const id = complete().identity;
    const g = {
      lastName: "Exemple",
      firstName: "Dominique",
      quality: "Mère",
      phone: "0639980003",
      email: "CAMILLE.exemple@exemple.test",
    };
    expect(fields(complete({ identity: { ...id, birthDate: "2009-06-01" }, guardian: g }))).toEqual(
      ["guardian.email"],
    );
  });

  it("drops an unreadable section instead of breaking the form", () => {
    const { data, warnings } = migrateDossierData(
      { identity: { firstName: 42 }, contact: { city: "Versailles" }, inconnu: true },
      DOSSIER_SCHEMA_VERSION,
    );
    expect(data.identity).toBeUndefined();
    expect(data.contact?.city).toBe("Versailles");
    expect(warnings).toHaveLength(2);
  });

  it("reads garbage as an empty draft", () => {
    expect(migrateDossierData(null, 1).data).toEqual({});
    expect(migrateDossierData([1, 2], 1).data).toEqual({});
  });
});

describe("modernizeDraft", () => {
  const activities = (list: string[]) =>
    modernizeDraft({ crf: { activities: list } }).crf?.activities;

  it("maps the old activity labels to the ones offered today", () => {
    const mapped = activities([
      "Secourisme (postes de secours)",
      "Urgence et réponse aux crises",
      "Formation grand public",
      "Communication et vie associative",
    ]);
    expect(mapped).toEqual(["Secours", "Urgence", "Formation", "Autre"]);
    expect(activities(["Secourisme", "Urgence et crises", "Formation du public"])).toEqual([
      "Secours",
      "Urgence",
      "Formation",
    ]);
    expect(activities(["Logistique", "Communication"])).toEqual(["Autre"]);
    for (const label of mapped ?? []) expect(ACTIVITY_OPTIONS).toContain(label);
  });

  it("merges an old label with its new one, and keeps an unknown label", () => {
    expect(
      activities(["Formation grand public", "Ancien choix", "Formation du public", "Logistique"]),
    ).toEqual(["Formation", "Ancien choix", "Autre"]);
  });

  it("forgets the work contacts, asked before lot 13", () => {
    const contact = complete().contact;
    const once = modernizeDraft({ contact: { ...contact, proPhone: "12", proEmail: "faux" } });
    expect(once).toEqual({ contact });
    expect(modernizeDraft(once)).toEqual(once);
  });

  it("forgets what the form no longer asks", () => {
    const base = complete();
    const once = modernizeDraft({
      ...base,
      identity: { ...base.identity, usageName: "Usage", secondFirstName: "Lou" },
      contact: { ...base.contact, addressComplement: "Bâtiment B" },
      emergency: { ...base.emergency, civility: "M", ...OLD_EMERGENCY, phone2: "1", email: "x" },
      profile: { hasLicense: false, ...OLD_PROFILE },
    });
    expect(once).toEqual(base);
  });

  it("a name at birth typed apart becomes the name: it is the one asked today", () => {
    const at = (birthName: string) =>
      modernizeDraft({ identity: { lastName: "Exemple", birthName } }).identity;
    expect(at("Fictif")).toEqual({ lastName: "Fictif" });
    expect(at(" ")).toEqual({ lastName: "Exemple" });
  });

  it("licence categories already chosen are a « Oui »", () => {
    const at = (profile: DossierDraft["profile"]) => modernizeDraft({ profile }).profile;
    expect(at({ licenses: ["B"] })).toEqual({ hasLicense: true, licenses: ["B"] });
    expect(at({ licenses: [] })).toEqual({ licenses: [] });
    expect(at({ hasLicense: false, licenses: ["B"] })).toEqual({
      hasLicense: false,
      licenses: ["B"],
    });
  });

  it("changes nothing else, and gives the same result twice", () => {
    const draft = complete({
      crf: { hasNivol: false, nivol: "123", activities: ["Formation grand public"] },
      profile: {
        skills: [{ label: "Informatique", level: "EXPERT" }],
        languages: [{ label: "Anglais", level: "FLUENT" }],
      },
    });
    const once = modernizeDraft(draft);
    expect(once).toEqual({
      ...draft,
      crf: { hasNivol: false, nivol: "123", activities: ["Formation"] },
    });
    expect(modernizeDraft(once)).toEqual(once);
    expect(draft.crf?.activities).toEqual(["Formation grand public"]);
    expect(modernizeDraft({})).toEqual({});
    expect(modernizeDraft({ crf: {} })).toEqual({ crf: {} });
  });

  it("is not part of reading: a sent dossier keeps its labels, levels and years", () => {
    const sent = {
      identity: { lastName: "Exemple", birthName: "Fictif" },
      emergency: OLD_EMERGENCY,
      contact: { proPhone: "0639980004", proEmail: "pro@exemple.test" },
      crf: { activities: ["Formation grand public"] },
      profile: {
        skills: [{ label: "Informatique", level: "EXPERT" }],
        diplomas: [{ label: "BAFA", year: "2019", issuer: "OTHER" }],
        profession: "Comptable",
        licenses: ["B"],
      },
    };
    for (const version of [3, 4, DOSSIER_SCHEMA_VERSION]) {
      expect(migrateDossierData(sent, version)).toEqual({ data: sent, warnings: [] });
    }
  });
});

describe("declaredCrf", () => {
  it("gives what is typed, unless the answer is « Non »", () => {
    expect(declaredCrf({})).toEqual({ nivol: "", crfEmail: "" });
    expect(declaredCrf({ crf: { nivol: " 123 ", crfEmail: " A@croix-rouge.fr " } })).toEqual({
      nivol: "123",
      crfEmail: "A@croix-rouge.fr",
    });
    expect(
      declaredCrf({
        crf: { hasNivol: false, nivol: "123", hasCrfEmail: false, crfEmail: "a@croix-rouge.fr" },
      }),
    ).toEqual({ nivol: "", crfEmail: "" });
  });
});

/**
 * Frozen copy of the version 3 draft schema, strict: the previous version of
 * the application must still read what this one writes (rollback). Never
 * update it with the current schema.
 */
const v3Text = (max: number) => z.string().max(max);
const v3Opt = (max: number) => v3Text(max).optional();
const v3Civility = z.enum(["MME", "M"]).optional();
const v3Diploma = z.strictObject({
  code: z
    .string()
    .regex(/^[A-Z0-9_]{1,20}$/)
    .optional(),
  label: v3Text(60),
  year: z.string().max(4).optional(),
  issuer: z.enum(["CRF", "CIVIL_PROTECTION", "SDIS", "EMPLOYER", "OTHER"]).optional(),
});
const VERSION_3_SCHEMA = z.strictObject({
  identity: z
    .strictObject({
      civility: v3Civility,
      lastName: v3Opt(50),
      birthName: v3Opt(50),
      usageName: v3Opt(50),
      firstName: v3Opt(50),
      secondFirstName: v3Opt(50),
      birthDate: v3Opt(10),
      birthCity: v3Opt(60),
      birthDepartment: v3Opt(60),
      birthCountry: v3Opt(60),
    })
    .optional(),
  contact: z
    .strictObject({
      street: v3Opt(100),
      addressComplement: v3Opt(100),
      postalCode: v3Opt(10),
      city: v3Opt(60),
      country: v3Opt(60),
      phone: v3Opt(20),
      email: v3Opt(120),
      proPhone: v3Opt(20),
      proEmail: v3Opt(120),
    })
    .optional(),
  crf: z
    .strictObject({
      alreadyVolunteer: z.boolean().optional(),
      hasNivol: z.boolean().optional(),
      nivol: v3Opt(20),
      hasCrfEmail: z.boolean().optional(),
      crfEmail: v3Opt(120),
      activities: z.array(v3Text(60)).max(4).optional(),
    })
    .optional(),
  emergency: z
    .strictObject({
      civility: v3Civility,
      lastName: v3Opt(50),
      firstName: v3Opt(50),
      relationship: v3Opt(40),
      address: v3Opt(100),
      postalCode: v3Opt(10),
      city: v3Opt(60),
      country: v3Opt(60),
      phone1: v3Opt(20),
      phone2: v3Opt(20),
      email: v3Opt(120),
    })
    .optional(),
  profile: z
    .strictObject({
      skills: z
        .array(
          z.strictObject({
            label: v3Text(60),
            level: z.enum(["BEGINNER", "CONFIRMED", "EXPERT"]).optional(),
          }),
        )
        .max(4)
        .optional(),
      profession: v3Opt(60),
      sector: v3Opt(60),
      company: v3Opt(60),
      languages: z
        .array(
          z.strictObject({
            label: v3Text(60),
            level: z.enum(["NOTIONS", "FLUENT", "BILINGUAL"]).optional(),
          }),
        )
        .max(3)
        .optional(),
      diplomas: z.array(v3Diploma).max(5).optional(),
      licenses: z.array(v3Text(10)).max(4).optional(),
    })
    .optional(),
  guardian: z
    .strictObject({
      lastName: v3Opt(50),
      firstName: v3Opt(50),
      quality: v3Opt(40),
      phone: v3Opt(20),
      email: v3Opt(120),
    })
    .optional(),
  consent: z.strictObject({ rgpd: z.boolean().optional() }).optional(),
  structure: z.string().max(100).optional(),
});

/** The only key added since: an older version leaves it out, the categories stay. */
const WITHOUT_LICENCE_ANSWER = (draft: DossierDraft): DossierDraft => {
  if (!draft.profile) return draft;
  const { hasLicense: _answer, ...profile } = draft.profile;
  return { ...draft, profile };
};

describe("version 5 is readable by version 3", () => {
  const full = complete({
    identity: {
      ...complete().identity,
      birthName: "Fictif",
      usageName: "Exemple",
      secondFirstName: "Lou",
    },
    contact: {
      ...complete().contact,
      addressComplement: "Bâtiment B",
      proPhone: "0639980004",
      proEmail: "pro@exemple.test",
    },
    crf: {
      alreadyVolunteer: true,
      hasNivol: true,
      nivol: "00012345678A",
      hasCrfEmail: true,
      crfEmail: "camille@croix-rouge.fr",
      activities: [...ACTIVITY_OPTIONS].slice(0, 4),
    },
    emergency: {
      ...complete().emergency,
      civility: "M",
      address: "2 rue des Exemples",
      postalCode: "78000",
      city: "Versailles",
      country: "France",
      phone2: "0639980005",
      email: "dominique@exemple.test",
    },
    profile: {
      skills: [{ label: "Informatique" }, { label: "Cuisine" }],
      languages: [{ label: "Anglais" }],
      diplomas: [{ code: "PSC", label: "PSC" }, { label: "BAFA" }],
      hasLicense: true,
      licenses: ["B"],
      profession: "Comptable",
      sector: "Services",
      company: "Exemple SA",
    },
    guardian: {
      lastName: "Exemple",
      firstName: "Dominique",
      quality: "Mère",
      phone: "0639980003",
      email: "parent@exemple.test",
    },
  });

  it("is version 5", () => {
    expect(DOSSIER_SCHEMA_VERSION).toBe(5);
  });

  it.each([
    [
      "a sent dossier of a minor",
      normalizeSubmission(
        { ...full, identity: { ...full.identity, birthDate: "2011-01-01" } },
        day,
      ),
    ],
    ["a sent dossier", { ...normalizeSubmission(full, day), structure: "UL" }],
    [
      "a sent dossier without the optional answers",
      normalizeSubmission(complete({ crf: {} }), day),
    ],
    ["a draft", modernizeDraft(full)],
    ["a draft just started", modernizeDraft({ identity: { firstName: "Camille" } })],
  ])("%s", (_name, draft) => {
    const json = stored(WITHOUT_LICENCE_ANSWER(draft));
    expect(VERSION_3_SCHEMA.parse(json)).toEqual(json);
  });
});

describe("normalisation at submission", () => {
  it("keeps labels only: no level, and no diploma", () => {
    const { profile } = normalizeSubmission(
      complete({
        profile: {
          skills: [{ label: " Informatique ", level: "EXPERT" }, { label: " " }],
          languages: [{ label: "Anglais", level: "FLUENT" }],
          diplomas: [
            { code: "PSC", label: "PSC", year: "2019", issuer: "OTHER" },
            { label: "BAFA", year: "21" },
          ],
        },
      }),
      day,
    );
    expect(profile?.skills).toEqual([{ label: "Informatique" }]);
    expect(profile?.languages).toEqual([{ label: "Anglais" }]);
    expect(profile).not.toHaveProperty("diplomas");
  });

  it("answers « Oui » only with a declared NIVOL or e-mail, and keeps « Non »", () => {
    const crf = (value: DossierDraft["crf"]) =>
      normalizeSubmission(complete({ crf: value }), day).crf;
    expect(crf({ nivol: "000 1234 5678 a", crfEmail: "A@Croix-Rouge.fr" })).toMatchObject({
      hasNivol: true,
      nivol: "00012345678A",
      hasCrfEmail: true,
      crfEmail: "a@croix-rouge.fr",
    });
    // A wrong form is sent as it was typed: a responsible will check it.
    expect(crf({ nivol: " 000 1234 567 a " })).toMatchObject({
      hasNivol: true,
      nivol: "000 1234 567 a",
    });
    const no = crf({
      hasNivol: false,
      nivol: "00012345678A",
      hasCrfEmail: false,
      crfEmail: "a@croix-rouge.fr",
    });
    expect(no).toMatchObject({ hasNivol: false, hasCrfEmail: false });
    expect(no?.nivol).toBeUndefined();
    expect(no?.crfEmail).toBeUndefined();
    // « Non » to « Déjà bénévole » says nothing about the two others.
    expect(JSON.parse(JSON.stringify(crf({ alreadyVolunteer: false })))).toEqual({
      alreadyVolunteer: false,
      activities: [],
    });
  });

  it("normalises phones, e-mails, NIVOL and licences", () => {
    const n = normalizeSubmission(
      complete({
        contact: { ...complete().contact, email: " Camille.Exemple@Exemple.TEST " },
        crf: { hasNivol: true, nivol: "000 1234 5678 a" },
        profile: { hasLicense: true, licenses: ["b"] },
      }),
      day,
    );
    expect(n.contact?.phone).toBe("0639980001");
    expect(n.contact?.email).toBe("camille.exemple@exemple.test");
    expect(n.crf?.nivol).toBe("00012345678A");
    expect(n.profile?.licenses).toEqual(["B"]);
  });
});

describe("attachment kinds", () => {
  it("never accepts a diploma copy (ADR-049) nor a membership form (ADR-098)", async () => {
    const { DOSSIER_ATTACHMENT_KINDS, RETIRED_DOCUMENT_KINDS } = await import("@/lib/dossierForms");
    expect(DOSSIER_ATTACHMENT_KINDS).toEqual(["PARENTAL_AUTH"]);
    expect(RETIRED_DOCUMENT_KINDS).toEqual(["DIPLOMA_COPY", "B3_ATTESTATION", "ADHESION"]);
  });
});
