import { z } from "zod";
import { ageOn } from "./age";
import { DIPLOMA_ISSUERS } from "./diplomas";
import { normalizeNivol } from "./nivol";
import { parsePhone } from "./phone";

/**
 * The online volunteer file (dossier): shape, draft schema (partial), and
 * submission rules (complete). Client-safe: the form validates with the same
 * rules as the server. Field names map to the three official PDF forms
 * (docs/dossier.md), which step 8 will fill.
 */

/**
 * Version of the stored JSON. 1: step 7. 2: e-mail of the legal guardian
 * (step 8, she signs with her own code). 3: declared diplomas are objects
 * (catalogue code, label, year, issuer; step 16) — a plain text of an older
 * version is read as `{ label }`. 4: same shape, readable by version 3; new
 * activity labels, and a sent dossier holds no level, year or issuer. 5
 * (ADR-098): `profile.hasLicense`, four activities, and fewer questions. The
 * fields no longer asked stay in the shape, to read the dossiers already sent.
 */
export const DOSSIER_SCHEMA_VERSION = 5;
/** From this version on, `identity.lastName` is the name at birth, the only name asked. */
export const BIRTH_NAME_SINCE = 5;

export const DOSSIER_STEPS = [
  "accueil",
  "identite",
  "coordonnees",
  "urgence",
  "representant",
  "profil",
  "relecture",
] as const;
export type DossierStep = (typeof DOSSIER_STEPS)[number];

export const DOSSIER_STEP_LABELS: Record<DossierStep, string> = {
  accueil: "Ton dossier",
  identite: "Ton identité",
  coordonnees: "Te joindre",
  urgence: "Personne à prévenir",
  representant: "Ton parent ou tuteur",
  profil: "Ton profil",
  relecture: "Relis ton dossier",
};

/** Section of the data → step of the form (where its errors are shown). */
export const SECTION_STEP = {
  identity: "identite",
  contact: "coordonnees",
  crf: "profil",
  emergency: "urgence",
  profile: "profil",
  guardian: "representant",
  attachments: "representant",
  consent: "relecture",
} as const satisfies Record<string, DossierStep>;
export type DossierSection = keyof typeof SECTION_STEP;

export const LIMITS = {
  activities: 4,
  skills: 4,
  languages: 3,
  diplomas: 5,
  licenses: 4,
} as const;

/** Lengths compatible with the fields of the PDF forms. */
const LEN = { name: 50, short: 60, text: 100, email: 120, phone: 20, postal: 10, quality: 40 };

const text = (max: number) => z.string().max(max, `${String(max)} caractères au maximum.`);
const opt = (max: number) => text(max).optional();
const yesNo = z.boolean().optional();
const civility = z.enum(["MME", "M"]).optional();
const SKILL_LEVELS = ["BEGINNER", "CONFIRMED", "EXPERT"] as const;
const LANGUAGE_LEVELS = ["NOTIONS", "FLUENT", "BILINGUAL"] as const;

/** A declared diploma; a plain text (versions 1 and 2) becomes `{ label }`. */
const diplomaObject = z.object({
  code: z
    .string()
    .regex(/^[A-Z0-9_]{1,20}$/)
    .optional(),
  label: text(LEN.short),
  year: z.string().max(4).optional(),
  issuer: z.enum(DIPLOMA_ISSUERS).optional(),
});
const diploma = z.union([
  text(LEN.short).transform((label): z.infer<typeof diplomaObject> => ({ label })),
  diplomaObject,
]);

/**
 * Draft: every field optional, only types and lengths checked, so an
 * incomplete or still invalid step can be saved and resumed.
 */
export const dossierDraftSchema = z.object({
  identity: z
    .object({
      civility,
      lastName: opt(LEN.name),
      birthName: opt(LEN.name),
      usageName: opt(LEN.name),
      firstName: opt(LEN.name),
      secondFirstName: opt(LEN.name),
      birthDate: opt(10),
      birthCity: opt(LEN.short),
      birthDepartment: opt(LEN.short),
      birthCountry: opt(LEN.short),
    })
    .partial()
    .optional(),
  contact: z
    .object({
      street: opt(LEN.text),
      addressComplement: opt(LEN.text),
      postalCode: opt(LEN.postal),
      city: opt(LEN.short),
      country: opt(LEN.short),
      phone: opt(LEN.phone),
      email: opt(LEN.email),
      /** No longer asked (lot 13): read in the older dossiers only, never sent again. */
      proPhone: opt(LEN.phone),
      proEmail: opt(LEN.email),
    })
    .partial()
    .optional(),
  crf: z
    .object({
      alreadyVolunteer: yesNo,
      hasNivol: yesNo,
      nivol: opt(20),
      hasCrfEmail: yesNo,
      crfEmail: opt(LEN.email),
      activities: z.array(text(LEN.short)).max(LIMITS.activities).optional(),
    })
    .partial()
    .optional(),
  emergency: z
    .object({
      civility,
      lastName: opt(LEN.name),
      firstName: opt(LEN.name),
      relationship: opt(LEN.quality),
      address: opt(LEN.text),
      postalCode: opt(LEN.postal),
      city: opt(LEN.short),
      country: opt(LEN.short),
      phone1: opt(LEN.phone),
      phone2: opt(LEN.phone),
      email: opt(LEN.email),
    })
    .partial()
    .optional(),
  profile: z
    .object({
      skills: z
        .array(z.object({ label: text(LEN.short), level: z.enum(SKILL_LEVELS).optional() }))
        .max(LIMITS.skills)
        .optional(),
      profession: opt(LEN.short),
      sector: opt(LEN.short),
      company: opt(LEN.short),
      languages: z
        .array(z.object({ label: text(LEN.short), level: z.enum(LANGUAGE_LEVELS).optional() }))
        .max(LIMITS.languages)
        .optional(),
      diplomas: z.array(diploma).max(LIMITS.diplomas).optional(),
      /** « As-tu le permis de conduire ? » Undefined in a dossier sent before version 5. */
      hasLicense: yesNo,
      licenses: z.array(text(10)).max(LIMITS.licenses).optional(),
    })
    .partial()
    .optional(),
  guardian: z
    .object({
      lastName: opt(LEN.name),
      firstName: opt(LEN.name),
      quality: opt(LEN.quality),
      phone: opt(LEN.phone),
      email: opt(LEN.email),
    })
    .partial()
    .optional(),
  consent: z.object({ rgpd: z.boolean().optional() }).partial().optional(),
  /** « Structure de rattachement » (setting UL_NAME), written at submission. */
  structure: z.string().max(100).optional(),
});

export type DossierDraft = z.infer<typeof dossierDraftSchema>;

export interface DossierIssue {
  section: DossierSection;
  step: DossierStep;
  /** Field path inside the section (« birthDate », « nivol »…). */
  field: string;
  message: string;
}

/** What the submission rules need besides the data. */
export interface SubmissionContext {
  /** Day of submission (00:00 UTC): age is computed on it. */
  day: Date;
  /** Kinds of the attachments already uploaded (« PARENTAL_AUTH »…). */
  attachmentKinds: readonly string[];
}

const blank = (v: string | undefined | null) => (v ?? "").trim() === "";
const isFrance = (v: string | undefined) => {
  const key = (v ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
  return key === "" || key === "france";
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `AAAA-MM-JJ`, a day that exists, at 00:00 UTC; null otherwise. */
export function parseIsoDay(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y = 0, m = 1, d = 1] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCDate() === d && date.getUTCMonth() === m - 1 ? date : null;
}

/** Age on the submission day, or null when the birth date is missing or invalid. */
export function dossierAge(draft: DossierDraft, day: Date): number | null {
  return ageOn(parseIsoDay(draft.identity?.birthDate), day);
}

/** A NIVOL was typed, but not in its form: 11 digits and a letter. */
export const nivolToCheck = (nivol: string): boolean =>
  nivol.trim() !== "" && normalizeNivol(nivol) === null;

/** What the candidate declares: "" when blank or when `hasNivol` / `hasCrfEmail` is false. */
export function declaredCrf(draft: DossierDraft): { nivol: string; crfEmail: string } {
  const crf = draft.crf ?? {};
  return {
    nivol: crf.hasNivol === false ? "" : (crf.nivol ?? "").trim(),
    crfEmail: crf.hasCrfEmail === false ? "" : (crf.crfEmail ?? "").trim(),
  };
}

/**
 * Rules of a complete dossier. Returns every issue, each with the step of the
 * form where it is shown. An empty list means the dossier can be submitted.
 */
export function submissionIssues(draft: DossierDraft, ctx: SubmissionContext): DossierIssue[] {
  const issues: DossierIssue[] = [];
  const add = (section: DossierSection, field: string, message: string) => {
    issues.push({ section, step: SECTION_STEP[section], field, message });
  };
  const required = (
    section: DossierSection,
    field: string,
    value: string | undefined,
    label: string,
  ) => {
    if (blank(value)) add(section, field, `${label} est obligatoire.`);
  };
  const phone = (
    section: DossierSection,
    field: string,
    value: string | undefined,
    need: boolean,
  ) => {
    if (blank(value)) {
      if (need) add(section, field, "Le téléphone est obligatoire.");
      return;
    }
    if (
      !parsePhone(value ?? "").normalized &&
      !/^\+\d{8,15}$/.test((value ?? "").replace(/[\s.\-()]/g, ""))
    ) {
      add(section, field, "Numéro invalide : 10 chiffres attendus (ex. 06 12 34 56 78).");
    }
  };
  const email = (
    section: DossierSection,
    field: string,
    value: string | undefined,
    need: boolean,
  ) => {
    if (blank(value)) {
      if (need) add(section, field, "L'e-mail est obligatoire.");
      return;
    }
    if (!EMAIL.test((value ?? "").trim())) add(section, field, "Adresse e-mail invalide.");
  };
  const postal = (
    section: DossierSection,
    field: string,
    value: string | undefined,
    country: string | undefined,
  ) => {
    if (blank(value)) {
      add(section, field, "Le code postal est obligatoire.");
      return;
    }
    if (isFrance(country) && !/^\d{5}$/.test((value ?? "").trim())) {
      add(section, field, "Code postal français : 5 chiffres.");
    }
  };

  const id = draft.identity ?? {};
  if (!id.civility) add("identity", "civility", "La civilité est obligatoire.");
  required("identity", "lastName", id.lastName, "Le nom");
  required("identity", "firstName", id.firstName, "Le prénom");
  const birth = parseIsoDay(id.birthDate);
  if (!birth) add("identity", "birthDate", "La date de naissance est obligatoire (JJ/MM/AAAA).");
  else if (birth.getTime() > ctx.day.getTime()) {
    add("identity", "birthDate", "La date de naissance est dans le futur.");
  } else if ((ageOn(birth, ctx.day) ?? 0) > 100) {
    add("identity", "birthDate", "La date de naissance donne plus de 100 ans : vérifie-la.");
  }
  required("identity", "birthCity", id.birthCity, "La ville de naissance");
  required("identity", "birthCountry", id.birthCountry, "Le pays de naissance");
  if (isFrance(id.birthCountry)) {
    required("identity", "birthDepartment", id.birthDepartment, "Le département de naissance");
  }

  const c = draft.contact ?? {};
  required("contact", "street", c.street, "L'adresse");
  postal("contact", "postalCode", c.postalCode, c.country);
  required("contact", "city", c.city, "La ville");
  required("contact", "country", c.country, "Le pays de résidence");
  phone("contact", "phone", c.phone, true);
  email("contact", "email", c.email, true);

  // Optional answers: only what is declared is checked. A NIVOL of a wrong form never blocks,
  // a responsible checks it (ADR-098).
  const declared = declaredCrf(draft);
  if (declared.crfEmail !== "") {
    const value = declared.crfEmail.toLowerCase();
    if (!EMAIL.test(value) || !value.endsWith("@croix-rouge.fr")) {
      add("crf", "crfEmail", "L'e-mail Croix-Rouge doit se terminer par @croix-rouge.fr.");
    }
  }

  const e = draft.emergency ?? {};
  required("emergency", "lastName", e.lastName, "Le nom");
  required("emergency", "firstName", e.firstName, "Le prénom");
  required("emergency", "relationship", e.relationship, "Le lien de parenté");
  phone("emergency", "phone1", e.phone1, true);

  const p = draft.profile ?? {};
  if (p.hasLicense === undefined) {
    add("profile", "hasLicense", "Dis si tu as le permis de conduire.");
  } else if (p.hasLicense && !answered(p.licenses)) {
    add("profile", "licenses", "Choisis au moins une catégorie.");
  }

  const age = birth ? ageOn(birth, ctx.day) : null;
  if (age !== null && age < 18) {
    const g = draft.guardian ?? {};
    required("guardian", "lastName", g.lastName, "Le nom de ton parent ou tuteur");
    required("guardian", "firstName", g.firstName, "Le prénom de ton parent ou tuteur");
    required("guardian", "quality", g.quality, "Le lien avec ton parent ou tuteur");
    phone("guardian", "phone", g.phone, true);
    email("guardian", "email", g.email, true);
    if (
      !blank(g.email) &&
      (g.email ?? "").trim().toLowerCase() === (draft.contact?.email ?? "").trim().toLowerCase()
    ) {
      add("guardian", "email", "Indique son e-mail, pas le tien.");
    }
  }
  if (age !== null && age < 16 && !ctx.attachmentKinds.includes("PARENTAL_AUTH")) {
    add("attachments", "PARENTAL_AUTH", "L'autorisation parentale est obligatoire avant 16 ans.");
  }

  if (draft.consent?.rgpd !== true) {
    add(
      "consent",
      "rgpd",
      "Coche la case pour confirmer que tu as lu l'information sur tes données.",
    );
  }
  return issues;
}

/** Steps shown for this draft: « Ton parent ou tuteur » only for a minor. */
export function visibleSteps(draft: DossierDraft, day: Date): DossierStep[] {
  const age = dossierAge(draft, day);
  return DOSSIER_STEPS.filter((s) => s !== "representant" || (age !== null && age < 18));
}

/** The steps with a number (« Étape 2 sur 4 »): four, or five under 18. */
export function numberedSteps(draft: DossierDraft, day: Date): DossierStep[] {
  return visibleSteps(draft, day).filter((s) => s !== "accueil" && s !== "relecture");
}

/** An answer: a text, a choice, a « Non ». A row of a list counts by its label. */
function answered(value: unknown): boolean {
  if (typeof value === "string") return !blank(value);
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.some(answered);
  if (value === null || typeof value !== "object") return false;
  return "label" in value ? answered(value.label) : Object.values(value).some(answered);
}

/**
 * Where a step stands. `missing` counts the answers to give or to correct;
 * `empty` is a step without any answer.
 */
export function stepState(
  step: DossierStep,
  draft: DossierDraft,
  issues: readonly DossierIssue[],
): { state: "empty" | "missing" | "done"; missing: number } {
  const missing = issues.filter((i) => i.step === step).length;
  const sections = Object.entries(SECTION_STEP).filter(([, s]) => s === step);
  if (!sections.some(([name]) => answered(draft[name as keyof DossierDraft]))) {
    return { state: "empty", missing };
  }
  return { state: missing > 0 ? "missing" : "done", missing };
}

/** An issue on something not given at all, rather than on a wrong answer. */
export function isUnanswered(draft: DossierDraft, issue: DossierIssue): boolean {
  if (issue.section === "attachments") return true;
  const section = draft[issue.section] as Record<string, unknown> | undefined;
  return !answered(section?.[issue.field]);
}

export interface MigratedDraft {
  data: DossierDraft;
  warnings: string[];
}

/**
 * Reads stored data of any `schemaVersion` into the current draft shape.
 * Version 0 (before step 7: flat `firstName`, `lastName`, `email`, `phone`)
 * is mapped; any section that no longer validates is dropped with a warning
 * instead of breaking the form.
 */
export function migrateDossierData(raw: unknown, version: number): MigratedDraft {
  const warnings: string[] = [];
  let source: Record<string, unknown> =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>) }
      : {};
  if (version < 1) {
    const flat = source;
    const pick = (k: string) => (typeof flat[k] === "string" ? flat[k] : undefined);
    source = {
      identity: { firstName: pick("firstName"), lastName: pick("lastName") },
      contact: { email: pick("email"), phone: pick("phone") },
    };
    const known = new Set(["firstName", "lastName", "email", "phone"]);
    const dropped = Object.keys(flat).filter((k) => !known.has(k));
    if (dropped.length > 0) {
      warnings.push(`Version ${String(version)} : champs ignorés (${dropped.join(", ")}).`);
    }
  }
  if (version >= 0 && version < 2) {
    // 1 → 2: the guardian gets an e-mail (her own signature code). Nothing to
    // convert; a minor's dossier of version 1 has to be completed.
    const g = source.guardian;
    if (g !== null && typeof g === "object" && !("email" in g)) {
      warnings.push("Version 1 : l'e-mail du représentant légal est à compléter.");
    }
  }
  if (version > DOSSIER_SCHEMA_VERSION) {
    warnings.push(
      `Version ${String(version)} plus récente que l'application : champs inconnus ignorés.`,
    );
  }
  const data: Record<string, unknown> = {};
  const shape = dossierDraftSchema.shape;
  for (const [key, value] of Object.entries(source)) {
    if (!(key in shape)) {
      warnings.push(`Section inconnue « ${key} » ignorée.`);
      continue;
    }
    const parsed = shape[key as keyof typeof shape].safeParse(value);
    if (parsed.success) data[key] = parsed.data;
    else warnings.push(`Section « ${key} » illisible, ignorée.`);
  }
  return { data: data, warnings };
}

/** Activity labels offered before version 5 → the same activity today. */
const RENAMED_ACTIVITIES: ReadonlyMap<string, string> = new Map([
  ["Secourisme (postes de secours)", "Secours"],
  ["Secourisme", "Secours"],
  ["Urgence et réponse aux crises", "Urgence"],
  ["Urgence et crises", "Urgence"],
  ["Formation grand public", "Formation"],
  ["Formation du public", "Formation"],
  ["Communication et vie associative", "Communication"],
]);
/** Activities that are no longer offered by name. */
const OTHER_ACTIVITIES: readonly string[] = ["Logistique", "Communication"];

/**
 * Wished activities, a renamed one under its label of today. Two different
 * ones never become the same: this is what compares a dossier and a page.
 */
export function activitiesToday(labels: readonly string[]): string[] {
  return [...new Set(labels.map((l) => RENAMED_ACTIVITIES.get(l.trim()) ?? l.trim()))];
}

/**
 * Draft only, any version, idempotent: the answers of an older form become
 * those of the form of today (ADR-098), and what it no longer asks is left
 * out, since the candidate would send it unseen. A name at birth typed apart
 * becomes the name, licence categories already chosen a « Oui ».
 * **Never on a dossier already sent**: its PDFs are generated after the
 * signature and must show what was signed, which is why `migrateDossierData`
 * does not call it.
 */
export function modernizeDraft(draft: DossierDraft): DossierDraft {
  const today = { ...draft };
  if (draft.identity) {
    const { birthName, usageName: _usage, secondFirstName: _second, ...identity } = draft.identity;
    today.identity = blank(birthName) ? identity : { ...identity, lastName: birthName };
  }
  if (draft.contact) {
    const {
      addressComplement: _complement,
      proPhone: _phone,
      proEmail: _email,
      ...contact
    } = draft.contact;
    today.contact = contact;
  }
  if (draft.crf?.activities) {
    const activities = activitiesToday(draft.crf.activities).map((label) =>
      OTHER_ACTIVITIES.includes(label) ? "Autre" : label,
    );
    today.crf = { ...draft.crf, activities: [...new Set(activities)] };
  }
  if (draft.emergency) {
    const {
      civility: _civility,
      address: _address,
      postalCode: _postalCode,
      city: _city,
      country: _country,
      phone2: _phone2,
      email: _email,
      ...emergency
    } = draft.emergency;
    today.emergency = emergency;
  }
  if (draft.profile) {
    const {
      profession: _profession,
      sector: _sector,
      company: _company,
      diplomas: _diplomas,
      ...profile
    } = draft.profile;
    today.profile =
      profile.hasLicense === undefined && answered(profile.licenses)
        ? { ...profile, hasLicense: true }
        : profile;
  }
  return today;
}

/**
 * Normalises a submitted draft (trimmed texts, phones, e-mails, NIVOL), ready
 * to store. A NIVOL of a wrong form stays as it was typed. What the form does not show is left out, the candidate would sign
 * it unseen: levels and fields of an older draft, categories after « Non ». Same
 * for the parent's details once the candidate is an adult on `day`, the day of
 * submission.
 */
export function normalizeSubmission(draft: DossierDraft, day: Date): DossierDraft {
  const t = (v: string | undefined) => {
    const s = (v ?? "").trim();
    return s === "" ? undefined : s;
  };
  const p = (v: string | undefined) => {
    const s = t(v);
    if (!s) return undefined;
    const parsed = parsePhone(s);
    return parsed.normalized ? (parsed.value ?? undefined) : s.replace(/[\s.\-()]/g, "");
  };
  const m = (v: string | undefined) => t(v)?.toLowerCase();
  const list = (v: string[] | undefined) => (v ?? []).map((x) => x.trim()).filter((x) => x !== "");
  const id = draft.identity ?? {};
  const c = draft.contact ?? {};
  const crf = draft.crf ?? {};
  const declared = declaredCrf(draft);
  const nivol = normalizeNivol(declared.nivol) ?? t(declared.nivol);
  const crfEmail = m(declared.crfEmail);
  /** « Oui » with a value, « Non » when answered, otherwise no answer. */
  const answer = (value: string | undefined, said: boolean | undefined) =>
    value !== undefined ? true : said === false ? false : undefined;
  const e = draft.emergency ?? {};
  const pr = draft.profile ?? {};
  const g = draft.guardian ?? {};
  const age = dossierAge(draft, day);
  return {
    identity: {
      civility: id.civility,
      lastName: t(id.lastName),
      firstName: t(id.firstName),
      birthDate: t(id.birthDate),
      birthCity: t(id.birthCity),
      birthDepartment: t(id.birthDepartment),
      birthCountry: t(id.birthCountry),
    },
    contact: {
      street: t(c.street),
      postalCode: t(c.postalCode),
      city: t(c.city),
      country: t(c.country),
      phone: p(c.phone),
      email: m(c.email),
    },
    crf: {
      alreadyVolunteer: crf.alreadyVolunteer,
      hasNivol: answer(nivol, crf.hasNivol),
      nivol,
      hasCrfEmail: answer(crfEmail, crf.hasCrfEmail),
      crfEmail,
      activities: list(crf.activities),
    },
    emergency: {
      lastName: t(e.lastName),
      firstName: t(e.firstName),
      relationship: t(e.relationship),
      phone1: p(e.phone1),
    },
    profile: {
      skills: (pr.skills ?? [])
        .filter((s) => !blank(s.label))
        .map((s) => ({ label: s.label.trim() })),
      languages: (pr.languages ?? [])
        .filter((l) => !blank(l.label))
        .map((l) => ({ label: l.label.trim() })),
      hasLicense: pr.hasLicense,
      licenses: pr.hasLicense === false ? [] : list(pr.licenses).map((l) => l.toUpperCase()),
    },
    ...(age !== null && age >= 18
      ? {}
      : {
          guardian: {
            lastName: t(g.lastName),
            firstName: t(g.firstName),
            quality: t(g.quality),
            phone: p(g.phone),
            email: m(g.email),
          },
        }),
    consent: { rgpd: draft.consent?.rgpd === true },
  };
}
