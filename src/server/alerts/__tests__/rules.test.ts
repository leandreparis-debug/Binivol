import { describe, expect, it } from "vitest";
import { personHref, type PersonPlace } from "@/lib/personTabs";
import {
  ALERT_CODES,
  ALERT_RULES,
  personAlerts,
  recordProblems,
  referenceAlerts,
  sortAlerts,
  type AlertCode,
  type AlertConfig,
  type AlertPerson,
  type AlertRecord,
  type AlertReference,
} from "../rules";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");

function ref(code: string, extra: Partial<AlertReference> = {}): AlertReference {
  return {
    id: `r_${code}`,
    code,
    label: code,
    kind: "TRAINING",
    active: true,
    forbiddenForMinors: false,
    validityMonths: null,
    expiresEndOfYear: true,
    prerequisiteIds: [],
    ...extra,
  };
}

const REFS = new Map(
  [
    ref("PSE", { prerequisiteIds: ["r_PSC"] }),
    ref("PSC"),
    ref("OPR"),
    ref("ECG"),
    ref("FCPSE"),
    ref("FCFPSE"),
    ref("F_CI", { label: "Formation chef d'intervention" }),
    ref("FCCI"),
    ref("CRB"),
    ref("GQS"),
    ref("TCAU"),
    ref("TCAS"),
    ref("OLD", { active: false }),
    ref("CHEF", { kind: "FUNCTION", forbiddenForMinors: true }),
  ].map((r) => [r.id, r]),
);

const passed = (code: string, date: string | null, expires: string | null): AlertRecord => ({
  referenceId: `r_${code}`,
  result: "PASSED",
  date: date ? d(date) : null,
  expiresAt: expires ? d(expires) : null,
  cancelledAt: null,
  sessionStart: null,
});

const CORE_OK = [
  passed("CRB", "2026-01-10", "2027-12-31"),
  passed("GQS", "2026-01-10", null),
  passed("TCAU", "2026-01-10", "2027-12-31"),
  passed("TCAS", "2026-01-10", "2027-12-31"),
];

/** The PSE with all it asks for. */
const HOLDS_PSE = ["PSE", "PSC", "OPR", "ECG"].map((code) => passed(code, "2026-01-10", null));

/** A volunteer without any alert. */
function clean(extra: Partial<AlertPerson> = {}): AlertPerson {
  return {
    id: "p1",
    ref: "P-00001",
    firstName: "Alix",
    lastName: "Exemple",
    usageName: null,
    status: "ACTIVE",
    nivol: "00012345678A",
    email: "alix@exemple.test",
    regularMinorSupervisor: false,
    purgeEligibleAt: null,
    pauseUntil: null,
    age: 30,
    b3CheckedAt: null,
    parentalAuthorization: false,
    records: CORE_OK,
    appointments: [],
    candidacyFollowUpAt: null,
    plannedFollowUps: [],
    ...extra,
  };
}

const config = (extra: Partial<AlertConfig> = {}): AlertConfig => ({
  day,
  alertDays: 60,
  coreCodes: ["CRB", "GQS", "TCAU", "TCAS"],
  companions: { PSE: ["OPR", "ECG"] },
  disabled: new Set(),
  ...extra,
});

const codes = (person: AlertPerson, cfg = config()) =>
  personAlerts(person, REFS, cfg).map((a) => a.code);

describe("alert rules", () => {
  it("names the person and the skill as the other screens do", () => {
    const refs = new Map(REFS).set(
      "r_F_CI",
      ref("F_CI", { label: "Formation chef d'intervention" }),
    );
    const [alert] = personAlerts(
      clean({
        usageName: "Usage",
        records: [...CORE_OK, passed("F_CI", "2020-01-01", "2025-12-31")],
      }),
      refs,
      config(),
    );
    expect(alert?.subject).toBe("Alix Usage");
    expect(alert?.message).toBe("Formation chef d'intervention : expirée depuis le 31/12/2025.");
  });

  it("a complete, up-to-date volunteer has no alert", () => {
    expect(codes(clean())).toEqual([]);
  });

  const cases: [AlertCode, Partial<AlertPerson>, Partial<AlertPerson>][] = [
    [
      "TRAINING_EXPIRED",
      { records: [...CORE_OK, passed("PSC", "2020-01-01", "2025-12-31")] },
      { records: [...CORE_OK, passed("PSC", "2026-01-01", "2027-12-31")] },
    ],
    [
      "MINOR_FORBIDDEN_FUNCTION",
      {
        age: 16,
        parentalAuthorization: true,
        appointments: [{ referenceId: "r_CHEF", startDate: d("2026-01-01"), endDate: null }],
      },
      {
        age: 19,
        appointments: [{ referenceId: "r_CHEF", startDate: d("2026-01-01"), endDate: null }],
      },
    ],
    [
      "COURSE_DUE",
      { records: [...CORE_OK, passed("F_CI", "2023-05-04", null)] },
      { records: [...CORE_OK, passed("F_CI", "2026-05-04", null)] },
    ],
    ["NIVOL_INVALID", { nivol: null }, { status: "CANDIDATE", nivol: null, records: [] }],
    [
      "INACTIVE_REFERENCE",
      {
        records: [
          ...CORE_OK,
          { ...passed("OLD", null, null), result: "REGISTERED", sessionStart: d("2026-12-01") },
        ],
      },
      {
        records: [
          ...CORE_OK,
          { ...passed("PSC", null, null), result: "REGISTERED", sessionStart: d("2026-12-01") },
        ],
      },
    ],
    [
      "TRAINING_EXPIRING",
      { records: [...CORE_OK, passed("PSC", "2025-01-01", "2026-12-01")] },
      { records: [...CORE_OK, passed("PSC", "2026-01-01", "2027-12-31")] },
    ],
    [
      "PREREQUISITE_MISSING",
      {
        records: [
          ...CORE_OK,
          passed("PSE", "2026-01-01", "2027-12-31"),
          passed("OPR", "2026-01-01", "2027-12-31"),
          passed("ECG", "2026-01-01", "2027-12-31"),
        ],
      },
      {
        records: [
          ...CORE_OK,
          passed("PSE", "2026-01-01", "2027-12-31"),
          passed("PSC", "2026-01-01", "2027-12-31"),
          passed("OPR", "2026-01-01", "2027-12-31"),
          passed("ECG", "2026-01-01", "2027-12-31"),
        ],
      },
    ],
    ["MINOR_NO_PARENTAL_AUTH", { age: 16 }, { age: 16, parentalAuthorization: true }],
    [
      "B3_DUE",
      { regularMinorSupervisor: true, b3CheckedAt: d("2025-12-31") },
      { regularMinorSupervisor: true, b3CheckedAt: d("2026-01-02") },
    ],
    [
      "CORE_INCOMPLETE",
      { records: CORE_OK.slice(0, 2) },
      { status: "CANDIDATE", nivol: null, records: [] },
    ],
    [
      "COMPANION_MISSING",
      {
        records: [
          ...CORE_OK,
          passed("PSC", "2026-01-01", "2027-12-31"),
          passed("PSE", "2026-01-01", "2027-12-31"),
          passed("OPR", "2026-01-01", "2027-12-31"),
        ],
      },
      { records: [...CORE_OK, passed("OPR", "2026-01-01", "2027-12-31")] },
    ],
    [
      "COURSE_WITHOUT_BASE",
      { records: [...CORE_OK, passed("FCPSE", "2026-03-01", "2026-12-31")] },
      {
        records: [
          ...CORE_OK,
          passed("PSC", "2026-01-01", null),
          passed("PSE", null, null),
          passed("FCPSE", "2026-03-01", "2026-12-31"),
        ],
      },
    ],
    [
      "PURGE_DUE",
      { status: "LEFT", purgeEligibleAt: d("2026-01-01") },
      { status: "LEFT", purgeEligibleAt: d("2027-01-01") },
    ],
    [
      "CANDIDACY_FOLLOW_UP_LATE",
      { candidacyFollowUpAt: d("2026-11-01") },
      { candidacyFollowUpAt: d("2026-11-06") },
    ],
    [
      "FOLLOW_UP_OVERDUE",
      { plannedFollowUps: [d("2026-10-01")] },
      { plannedFollowUps: [d("2026-12-01")] },
    ],
    [
      "PAUSE_RETURN_PASSED",
      { status: "PAUSED", pauseUntil: d("2026-11-01") },
      { status: "PAUSED", pauseUntil: d("2026-11-30") },
    ],
    [
      "RESULT_PENDING",
      {
        records: [
          ...CORE_OK,
          { ...passed("PSC", null, null), result: "REGISTERED", sessionStart: d("2026-10-01") },
        ],
      },
      {
        records: [
          ...CORE_OK,
          { ...passed("PSC", null, null), result: "REGISTERED", sessionStart: d("2026-12-01") },
        ],
      },
    ],
    ["PROFILE_INCOMPLETE", { email: null }, { email: "x@exemple.test" }],
    [
      "ERASURE_PENDING",
      {
        overdueErasure: {
          reason: "ATTESTATION",
          unreadableDraft: false,
          contacts: false,
          address: true,
          birth: true,
        },
      },
      { overdueErasure: null },
    ],
  ];

  it.each(cases)("%s: raised on the positive case, not on the negative one", (code, yes, no) => {
    expect(codes(clean(yes))).toContain(code);
    expect(codes(clean(no))).not.toContain(code);
  });

  it("covers every person rule", () => {
    expect(new Set(cases.map((c) => c[0]))).toEqual(
      new Set(ALERT_CODES.filter((c) => c !== "REFERENCE_NO_VALIDITY")),
    );
  });

  it("a disabled rule raises nothing", () => {
    expect(
      codes(clean({ email: null }), config({ disabled: new Set(["PROFILE_INCOMPLETE"]) })),
    ).toEqual([]);
  });

  describe("a date is taken: no alert for that training any more (ADR-103)", () => {
    const planned = (code: string, on = "2026-12-12") => ({
      ...passed(code, null, null),
      result: "REGISTERED" as const,
      sessionStart: d(on),
    });
    const told = (...records: AlertRecord[]) =>
      personAlerts(clean({ records }), REFS, config()).map((a) => `${a.code} ${a.message}`);
    const soon = passed("PSC", "2024-12-01", "2026-12-20");
    const over = passed("PSC", "2024-01-01", "2026-01-01");

    it("one about to expire, or over", () => {
      expect(told(...CORE_OK, soon)).toHaveLength(1);
      expect(told(...CORE_OK, over)).toHaveLength(1);
      expect(told(...CORE_OK, soon, planned("PSC"))).toEqual([]);
      expect(told(...CORE_OK, over, planned("PSC"))).toEqual([]);
    });

    it("the FCPSE when the FCFPSE that is worth it is planned", () => {
      const fcpse = passed("FCPSE", "2026-03-01", "2026-12-31");
      expect(told(...CORE_OK, ...HOLDS_PSE, fcpse)).toHaveLength(1);
      expect(told(...CORE_OK, ...HOLDS_PSE, fcpse, planned("FCFPSE"))).toEqual([]);
    });

    it("the modules of the common core: only those without a date are named", () => {
      expect(told(...CORE_OK.slice(0, 3), planned("TCAS"))).toEqual([]);
      expect(told(...CORE_OK.slice(0, 2), planned("TCAS"))).toEqual([
        expect.stringMatching(/^CORE_INCOMPLETE Manque : \w+\.$/),
      ]);
    });

    it("a date without a day, or gone by, is not a date taken", () => {
      const open = { ...planned("PSC"), sessionStart: null };
      expect(told(...CORE_OK, soon, open)).toHaveLength(1);
      expect(told(...CORE_OK, soon, planned("PSC", "2026-10-01")).join()).toContain(
        "TRAINING_EXPIRING",
      );
    });
  });

  it("the common core of the PSE: what is missing without a date taken", () => {
    const pse = [
      ...CORE_OK,
      passed("PSC", "2026-01-01", "2027-12-31"),
      passed("PSE", "2026-01-01", "2027-12-31"),
      {
        ...passed("ECG", null, null),
        result: "REGISTERED" as const,
        sessionStart: d("2026-12-12"),
      },
    ];
    const [alert] = personAlerts(clean({ records: pse }), REFS, config());
    expect(alert).toMatchObject({
      code: "COMPANION_MISSING",
      message: "Manque : OPR.",
    });
    expect(ALERT_RULES.COMPANION_MISSING.label).toBe("Tronc commun PSE incomplet");
    // As for the common core: the people who are active or paused.
    expect(codes(clean({ records: pse, status: "PAUSED" }))).toContain("COMPANION_MISSING");
    expect(codes(clean({ records: pse, status: "SUSPENDED" }))).not.toContain("COMPANION_MISSING");
  });

  it("an FCPSE made up for by an FCFPSE is not to renew; the FCFPSE is, once", () => {
    const told = (...lines: AlertRecord[]) =>
      personAlerts(clean({ records: [...CORE_OK, ...HOLDS_PSE, ...lines] }), REFS, config()).map(
        (a) => `${a.code} ${a.referenceId}`,
      );
    const fcpse = passed("FCPSE", "2026-03-01", "2026-12-31");
    expect(told(fcpse)).toEqual(["TRAINING_EXPIRING r_FCPSE"]);
    expect(told(fcpse, passed("FCFPSE", "2026-05-01", "2027-12-31"))).toEqual([]);
    expect(told(fcpse, passed("FCFPSE", "2025-05-01", "2026-12-31"))).toEqual([
      "TRAINING_EXPIRING r_FCPSE",
      "TRAINING_EXPIRING r_FCFPSE",
    ]);
    const old = passed("FCPSE", "2024-03-01", "2024-12-31");
    expect(told(old, passed("FCFPSE", "2024-05-01", "2025-12-31"))).toEqual([
      "TRAINING_EXPIRED r_FCFPSE",
    ]);
  });

  it("an FCPSE without a PSE: one line to correct, no deadline", () => {
    const told = (...lines: AlertRecord[]) =>
      personAlerts(clean({ records: [...CORE_OK, ...lines] }), REFS, config());
    const soon = passed("FCPSE", "2026-03-01", "2026-12-31");
    const over = passed("FCFPSE", "2023-03-01", "2024-12-31");
    expect(told(soon, over)).toMatchObject([
      {
        code: "COURSE_WITHOUT_BASE",
        priority: "MEDIUM",
        referenceId: "r_PSE",
        message: "FCPSE et FCFPSE sans PSE : ajoute cette formation, ou corrige la ligne.",
      },
    ]);
    // A PSE without a date is held: nothing to correct, the FCPSE has its deadline.
    const undated = [...HOLDS_PSE.slice(1), passed("PSE", null, null)];
    expect(told(...undated, soon).map((a) => a.code)).toEqual(["TRAINING_EXPIRING"]);
    // Only planned: nothing is done yet.
    const planned = { ...passed("FCPSE", "2026-12-01", null), result: "REGISTERED" as const };
    expect(told(planned)).toEqual([]);
  });

  it("the F_CI asks for an FCCI every year: one line, never of high priority", () => {
    const told = (status: AlertPerson["status"], ...lines: AlertRecord[]) =>
      personAlerts(clean({ status, records: [...CORE_OK, ...lines] }), REFS, config());
    const base = passed("F_CI", "2023-05-04", null);
    const due = {
      code: "COURSE_DUE",
      priority: "MEDIUM",
      referenceId: "r_FCCI",
      message: "FCCI à faire : Formation chef d'intervention se recycle chaque année.",
    };
    const last = passed("FCCI", "2025-03-01", "2025-12-31");
    for (const lines of [[base], [base, last]])
      for (const status of ["ACTIVE", "PAUSED"] as const)
        expect(told(status, ...lines)).toMatchObject([due]);
    // As the common cores: not asked of somebody suspended.
    expect(told("SUSPENDED", base, last)).toEqual([]);
    expect(told("ACTIVE", base, passed("FCCI", "2026-03-01", "2027-12-31"))).toEqual([]);
    expect(told("ACTIVE", passed("FCCI", "2026-03-01", "2026-12-31"))).toMatchObject([
      {
        code: "COURSE_WITHOUT_BASE",
        referenceId: "r_F_CI",
        message:
          "FCCI sans Formation chef d'intervention : ajoute cette formation, ou corrige la ligne.",
      },
    ]);
  });

  it("the common core names every module missing, in the order of the setting", () => {
    const [alert] = personAlerts(clean({ records: CORE_OK.slice(0, 1) }), REFS, config());
    expect(alert).toMatchObject({ code: "CORE_INCOMPLETE", message: "Manque : GQS, TCAU, TCAS." });
  });

  it("an alert links to the right tab, no alert for a person who left without purge date", () => {
    const [alert] = personAlerts(clean({ plannedFollowUps: [d("2026-10-01")] }), REFS, config());
    expect(alert?.href).toBe("/benevoles/P-00001?onglet=activite#suivi");
    expect(codes(clean({ status: "LEFT", nivol: null, email: null }))).toEqual([]);
  });

  it("what is corrected in « Dossier » leads there", () => {
    const hrefs = Object.fromEntries(
      personAlerts(clean({ age: 16, email: null }), REFS, config()).map((a) => [a.code, a.href]),
    );
    expect(hrefs).toMatchObject({
      MINOR_NO_PARENTAL_AUTH: "/benevoles/P-00001?onglet=dossier",
      PROFILE_INCOMPLETE: "/benevoles/P-00001?onglet=dossier",
    });
  });

  it("a missing date of training is never asked for", () => {
    const undated = { records: clean().records.map((r) => ({ ...r, date: null })) };
    expect(codes(clean(undated))).toEqual([]);
    expect(recordProblems(clean(undated))).toEqual([]);
  });

  it("every rule leads to a place of the person page", () => {
    const places: Record<PersonPlace, true> = {
      apercu: true,
      b3: true,
      formations: true,
      activite: true,
      dossier: true,
      fonctions: true,
      missions: true,
      suivi: true,
      documents: true,
      arrivee: true,
      historique: true,
      journal: true,
      journalEntier: true,
    };
    for (const code of ALERT_CODES) expect(places, code).toHaveProperty(ALERT_RULES[code].place);
    const [late] = personAlerts(
      clean({ status: "CANDIDATE", records: [], candidacyFollowUpAt: d("2026-10-01") }),
      REFS,
      config(),
    );
    expect(late).toMatchObject({
      code: "CANDIDACY_FOLLOW_UP_LATE",
      href: personHref("P-00001", "arrivee"),
    });
  });

  it("an alert names the training or function to act on, null when there is not exactly one", () => {
    const about = (extra: Partial<AlertPerson>) =>
      Object.fromEntries(
        personAlerts(clean(extra), REFS, config()).map((a) => [a.code, a.referenceId]),
      );
    expect(about({ records: [...CORE_OK, passed("PSC", "2020-01-01", "2025-12-31")] })).toEqual({
      TRAINING_EXPIRED: "r_PSC",
    });
    expect(about({ records: [...CORE_OK, passed("PSC", "2024-01-01", "2026-12-01")] })).toEqual({
      TRAINING_EXPIRING: "r_PSC",
    });
    // The training that is missing, not the one that needs it.
    const pse = passed("PSE", "2026-01-01", "2027-12-31");
    expect(about({ records: [...CORE_OK, pse] })).toEqual({
      PREREQUISITE_MISSING: "r_PSC",
      COMPANION_MISSING: null,
    });
    const psc = passed("PSC", "2026-01-01", "2027-12-31");
    const opr = passed("OPR", "2026-01-01", "2027-12-31");
    expect(about({ records: [...CORE_OK, pse, psc, opr] })).toEqual({ COMPANION_MISSING: "r_ECG" });
    expect(
      about({
        records: [
          ...CORE_OK,
          { ...passed("PSC", null, null), result: "REGISTERED", sessionStart: d("2026-10-01") },
          { ...passed("OLD", null, null), result: "REGISTERED", sessionStart: d("2026-12-01") },
        ],
      }),
    ).toEqual({ RESULT_PENDING: "r_PSC", INACTIVE_REFERENCE: "r_OLD" });
    expect(
      about({
        age: 16,
        parentalAuthorization: true,
        appointments: [{ referenceId: "r_CHEF", startDate: null, endDate: null }],
      }),
    ).toEqual({ MINOR_FORBIDDEN_FUNCTION: "r_CHEF" });
    expect(about({ records: [], nivol: null })).toEqual({
      NIVOL_INVALID: null,
      CORE_INCOMPLETE: null,
    });
  });

  it("reference alert: a training without validity nor 31/12 rule (INFO)", () => {
    const alerts = referenceAlerts(
      [
        ref("A", { expiresEndOfYear: false }),
        ref("B"),
        ref("C", { kind: "FUNCTION", expiresEndOfYear: false }),
      ],
      { disabled: new Set() },
    );
    expect(alerts.map((a) => [a.code, a.priority, a.subject, a.referenceId])).toEqual([
      ["REFERENCE_NO_VALIDITY", "INFO", "A : A", "r_A"],
    ]);
  });

  it("sorts by priority then subject; priorities are those of the specification", () => {
    const alerts = sortAlerts([
      ...personAlerts(clean({ email: null, nivol: null }), REFS, config()),
    ]);
    expect(alerts.map((a) => a.priority)).toEqual(["HIGH", "LOW"]);
    expect(ALERT_RULES.TRAINING_EXPIRED.priority).toBe("HIGH");
    expect(ALERT_RULES.CORE_INCOMPLETE.priority).toBe("MEDIUM");
    expect(ALERT_RULES.RESULT_PENDING.priority).toBe("LOW");
  });
});

describe("erasure of the address and birth (ADR-084)", () => {
  const incomplete = (person: Partial<AlertPerson>, cfg: Partial<AlertConfig> = {}) =>
    personAlerts(clean({ age: null, ...person }), REFS, config(cfg)).find(
      (a) => a.code === "PROFILE_INCOMPLETE",
    );

  it.each([true, false])("no birth asked with a NIVOL, even malformed (setting ON: %s)", (on) => {
    expect(incomplete({}, { erasureOn: on })).toBeUndefined();
    expect(incomplete({ nivol: "123" }, { erasureOn: on })).toBeUndefined();
    // What else is missing is still said.
    expect(incomplete({ nivol: "123", email: null }, { erasureOn: on })?.message).toBe(
      "Manque : e-mail.",
    );
  });

  it.each([true, false])("without a NIVOL the birth is still asked (setting ON: %s)", (on) => {
    const candidate = { status: "CANDIDATE", nivol: null, records: [] } as const;
    expect(incomplete(candidate, { erasureOn: on })?.message).toBe("Manque : date de naissance.");
  });

  const owed = { address: true, birth: true, contacts: false, unreadableDraft: false };
  it.each([
    [
      "ATTESTATION",
      owed,
      "Adresse et naissance à effacer : l'attestation n'est pas rangée.",
      "arrivee",
    ],
    [
      "ATTESTATION",
      { ...owed, birth: false },
      "Adresse à effacer : l'attestation n'est pas rangée.",
      "arrivee",
    ],
    [
      "ATTESTATION_BIRTH",
      owed,
      "Adresse et naissance à effacer : le dossier signé n'a pas de date de naissance lisible, l'attestation ne peut pas être faite.",
      "arrivee",
    ],
    [
      "ATTESTATION_FILE",
      owed,
      "Adresse et naissance à effacer : le fichier de l'attestation n'a pas pu être relu.",
      "arrivee",
    ],
    [
      "DOSSIER_IN_PROGRESS",
      owed,
      "Adresse et naissance à effacer : un dossier est en cours. Termine-le, ou classe-le s'il est envoyé sans aucune signature.",
      "arrivee",
    ],
    [
      "UNREADABLE",
      owed,
      "Adresse et naissance à effacer : une donnée est illisible. Vérifie sa naissance et ses dossiers.",
      "arrivee",
    ],
    [
      "UNREADABLE",
      { ...owed, unreadableDraft: true },
      "Adresse et naissance à effacer : un brouillon de dossier est illisible. Ouvre-le sur place et corrige la date de naissance.",
      "arrivee",
    ],
    [
      "BIRTH_UNKNOWN",
      owed,
      "Adresse et naissance à effacer : sa date de naissance est inconnue, et un parent a signé ou donné son autorisation. Saisis-la.",
      "arrivee",
    ],
    [
      "LATE",
      { ...owed, address: false },
      "Naissance à effacer : l'effacement n'a pas encore eu lieu.",
      "arrivee",
    ],
  ] as const)("ERASURE_PENDING %s %o", (reason, what, message, place) => {
    const overdueErasure = { reason, ...what };
    const [alert] = personAlerts(clean({ overdueErasure }), REFS, config());
    expect(alert).toMatchObject({
      code: "ERASURE_PENDING",
      priority: "HIGH",
      topic: "integration",
      message,
      href: personHref("P-00001", place),
    });
  });

  it.each(["OFF", "NO_NIVOL", "OPEN_CANDIDACY", "READY"] as const)(
    "%s: nothing is wrong yet, no alert",
    (reason) => {
      const overdueErasure = { reason, ...owed };
      expect(personAlerts(clean({ overdueErasure }), REFS, config())).toEqual([]);
    },
  );
});

describe("recordProblems (« Fiche à corriger »)", () => {
  it("finds nothing on a complete record", () => {
    expect(recordProblems(clean())).toEqual([]);
  });

  it("names each problem, the most urgent first", () => {
    const wrong = clean({
      nivol: null,
      email: null,
      age: 16,
      records: [passed("PSE", null, null)],
    });
    expect(recordProblems(wrong)).toEqual(["NIVOL_MISSING", "NO_PARENTAL_AUTH", "NO_EMAIL"]);
    expect(recordProblems(clean({ nivol: "123" }))).toEqual(["NIVOL_INVALID"]);
    expect(recordProblems(clean({ age: 16, parentalAuthorization: true }))).toEqual([]);
  });

  it("asks for the birth date only without a NIVOL, like the alert", () => {
    expect(recordProblems(clean({ age: null }))).toEqual([]);
    expect(recordProblems(clean({ age: null, nivol: "123" }))).toEqual(["NIVOL_INVALID"]);
    expect(recordProblems(clean({ age: null, nivol: null }))).toEqual([
      "NIVOL_MISSING",
      "NO_BIRTH_DATE",
    ]);
    expect(codes(clean({ age: null }))).not.toContain("PROFILE_INCOMPLETE");
  });

  it("does not ask a candidate for a NIVOL", () => {
    expect(recordProblems(clean({ status: "CANDIDATE", nivol: null }))).toEqual([]);
    expect(recordProblems(clean({ status: "CANDIDATE", nivol: null, age: null }))).toEqual([
      "NO_BIRTH_DATE",
    ]);
  });

  it("does not count a planned training without a date", () => {
    const planned = { ...passed("PSE", null, null), result: "REGISTERED" as const };
    expect(recordProblems(clean({ records: [planned] }))).toEqual([]);
  });
});
