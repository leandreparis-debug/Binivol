// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Alert, AlertCode } from "@/server/alerts/rules";
import { ALERT_RULES } from "@/server/alerts/rules";
import {
  canDo,
  companionCores,
  coreModules,
  handleItems,
  type CoreModule,
} from "@/server/personGlance";
import type { TrainingLine } from "@/server/services/personProfile";
import type { ReferenceOption } from "@/server/services/trainings";
import type { NeedReason, TrainingNeed } from "@/server/trainingNeeds";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-12-29");
const PAST = day("2026-12-12");
const LATER = day("2027-01-12");

const line = (code: string, patch: Partial<TrainingLine> = {}): TrainingLine => ({
  id: `${code}-line`,
  ref: `F-${code}`,
  referenceId: `ref-${code}`,
  code,
  label: `Formation ${code}`,
  result: "PASSED",
  date: day("2026-01-10"),
  lastDay: day("2026-01-10"),
  pending: false,
  comesBackAfterMiss: false,
  expiresAt: null,
  deadline: "ok",
  place: null,
  cancelled: false,
  dateCancelledAt: null,
  ...patch,
});
const waiting = (code: string, at: Date | null, patch: Partial<TrainingLine> = {}) =>
  line(code, {
    result: "REGISTERED",
    pending: true,
    date: at,
    lastDay: at,
    deadline: null,
    ...patch,
  });
const need = (
  code: string,
  reason: NeedReason = { kind: "EXPIRED", at: day("2026-11-30") },
): TrainingNeed => ({
  personId: "p1",
  referenceId: `ref-${code}`,
  wishId: null,
  reasons: [reason],
});
const alert = (code: AlertCode, about: string | null = null): Alert => ({
  code,
  priority: ALERT_RULES[code].priority,
  topic: ALERT_RULES[code].topic,
  personId: "p1",
  referenceId: about && `ref-${about}`,
  subject: "Anne Exemple",
  message: `message ${code}`,
  href: "/benevoles/P-00001",
});
const reference = (code: string, active = true) =>
  ({ id: `ref-${code}`, code, label: `Formation ${code}`, active }) as ReferenceOption;
const REFERENCES = ["PSE", "PSC", "CRB", "GQS", "TCAU", "TCAS", "OPR", "ECG"].map((c) =>
  reference(c),
);
const coreModule = (code: string, state: CoreModule["state"]): CoreModule => ({
  code,
  state,
  date: null,
});

/** « VALIDATE PSE », « REGISTER CRB », « ALERT B3_DUE », in the order of the screen. */
const told = (input: Partial<Parameters<typeof handleItems>[0]>) =>
  handleItems(
    {
      lines: [],
      needs: [],
      alerts: [],
      core: [],
      companions: [],
      references: REFERENCES,
      ...input,
    },
    TODAY,
  ).map((i) => `${i.kind} ${i.kind === "VALIDATE" ? i.line.code : i.code}`);

describe("handleItems", () => {
  it.each<[string, Partial<Parameters<typeof handleItems>[0]>, string[]]>([
    ["nothing to do", { lines: [line("PSE")], core: [coreModule("CRB", "HELD")] }, []],
    [
      "the order: past, high alerts, to register, other alerts, planned",
      {
        lines: [waiting("PSC", LATER), waiting("PSE", PAST)],
        needs: [need("TCAU")],
        alerts: [alert("NIVOL_INVALID"), alert("B3_DUE")],
        core: [coreModule("CRB", "MISSING")],
      },
      [
        "VALIDATE PSE",
        "ALERT NIVOL_INVALID",
        "REGISTER TCAU",
        "REGISTER CRB",
        "ALERT B3_DUE",
        "VALIDATE PSC",
      ],
    ],
    [
      "an expired training and its alert give one line",
      { needs: [need("PSE")], alerts: [alert("TRAINING_EXPIRED", "PSE")] },
      ["REGISTER PSE"],
    ],
    [
      "an expired training already planned again gives one line",
      { lines: [waiting("PSE", LATER)], alerts: [alert("TRAINING_EXPIRED", "PSE")] },
      ["VALIDATE PSE"],
    ],
    [
      "a past date tells the alert about its result",
      { lines: [waiting("PSE", PAST)], alerts: [alert("RESULT_PENDING", "PSE")] },
      ["VALIDATE PSE"],
    ],
    [
      "an inactive reference keeps its alert next to the line",
      { lines: [waiting("PSE", LATER)], alerts: [alert("INACTIVE_REFERENCE", "PSE")] },
      ["ALERT INACTIVE_REFERENCE", "VALIDATE PSE"],
    ],
    [
      "a suspended person, never listed in « À inscrire », keeps her expired alert",
      { alerts: [alert("TRAINING_EXPIRED", "PSE")] },
      ["ALERT TRAINING_EXPIRED"],
    ],
    [
      "a candidate: her request and her late follow-up, no core module",
      {
        needs: [need("PSC", { kind: "WISH", at: PAST, priority: 0, comment: null })],
        alerts: [alert("CANDIDACY_FOLLOW_UP_LATE")],
      },
      ["REGISTER PSC", "ALERT CANDIDACY_FOLLOW_UP_LATE"],
    ],
    [
      "a registered module leaves « Inscrire »",
      {
        lines: [waiting("CRB", LATER)],
        core: [coreModule("CRB", "PLANNED"), coreModule("TCAU", "MISSING")],
        alerts: [alert("CORE_INCOMPLETE")],
      },
      ["REGISTER TCAU", "VALIDATE CRB"],
    ],
    [
      "a module whose day has passed waits for its result only",
      { lines: [waiting("CRB", PAST)], core: [coreModule("CRB", "MISSING")] },
      ["VALIDATE CRB"],
    ],
    [
      "an expired module already in « À inscrire » is there once",
      { needs: [need("CRB")], core: [coreModule("CRB", "EXPIRED")] },
      ["REGISTER CRB"],
    ],
    [
      "a module that nobody can be registered for keeps the alert",
      {
        core: [coreModule("TCAS", "MISSING")],
        references: [reference("TCAS", false)],
        alerts: [alert("CORE_INCOMPLETE")],
      },
      ["ALERT CORE_INCOMPLETE"],
    ],
    [
      "two dates of one training: the past one",
      { lines: [waiting("PSE", LATER), waiting("PSE", PAST)] },
      ["VALIDATE PSE"],
    ],
    [
      "today is not passed yet",
      { lines: [waiting("PSE", TODAY)], alerts: [alert("NIVOL_INVALID")] },
      ["ALERT NIVOL_INVALID", "VALIDATE PSE"],
    ],
    [
      "a result to confirm without a date is not lost",
      { lines: [waiting("PSC", null, { result: "TO_CONFIRM" })] },
      ["VALIDATE PSC"],
    ],
    [
      "a registration without a date is to register again",
      { lines: [waiting("PSC", null)], needs: [need("PSC", { kind: "NO_DATE" })] },
      ["REGISTER PSC"],
    ],
    [
      "an old result to confirm does not hide an expired training",
      {
        lines: [
          line("PSE", { date: day("2022-03-01"), expiresAt: day("2025-12-31") }),
          waiting("PSE", day("2021-01-01"), { result: "TO_CONFIRM" }),
        ],
        needs: [need("PSE")],
      },
      ["REGISTER PSE"],
    ],
    [
      "nor the alert of a person who is not in « À inscrire »",
      {
        lines: [waiting("PSE", day("2021-01-01"), { result: "TO_CONFIRM" })],
        alerts: [alert("TRAINING_EXPIRED", "PSE")],
      },
      ["ALERT TRAINING_EXPIRED"],
    ],
    [
      "an old or undated result to confirm says nothing next to a valid pass",
      {
        lines: [
          line("PSE"),
          waiting("PSE", day("2021-01-01"), { result: "TO_CONFIRM" }),
          line("PSC", { date: null }),
          waiting("PSC", null, { result: "TO_CONFIRM" }),
        ],
      },
      [],
    ],
    [
      "otherwise it comes last, after the trainings planned later",
      {
        lines: [waiting("PSE", day("2021-01-01"), { result: "TO_CONFIRM" }), waiting("PSC", LATER)],
        alerts: [alert("B3_DUE")],
      },
      ["ALERT B3_DUE", "VALIDATE PSC", "VALIDATE PSE"],
    ],
    [
      "a core module never passed: « Inscrire » first, the old result to confirm last",
      {
        lines: [
          waiting("TCAU", day("2021-01-01"), { result: "TO_CONFIRM" }),
          waiting("PSC", LATER),
        ],
        core: [coreModule("TCAU", "MISSING")],
        alerts: [alert("CORE_INCOMPLETE"), alert("B3_DUE")],
      },
      ["REGISTER TCAU", "ALERT B3_DUE", "VALIDATE PSC", "VALIDATE TCAU"],
    ],
    [
      "two old results for one core module are there once",
      {
        lines: [
          waiting("TCAU", day("2021-01-01"), { result: "TO_CONFIRM" }),
          waiting("TCAU", null, { result: "TO_CONFIRM" }),
        ],
        core: [coreModule("TCAU", "MISSING")],
      },
      ["REGISTER TCAU", "VALIDATE TCAU"],
    ],
    [
      "an old result to confirm hides no alert about its training",
      {
        lines: [waiting("PSE", day("2021-01-01"), { result: "TO_CONFIRM" })],
        alerts: [alert("COMPANION_MISSING", "PSE")],
      },
      ["ALERT COMPANION_MISSING", "VALIDATE PSE"],
    ],
    [
      "a recent result to confirm is still first",
      {
        lines: [waiting("PSE", PAST, { result: "TO_CONFIRM" })],
        alerts: [alert("NIVOL_INVALID")],
      },
      ["VALIDATE PSE", "ALERT NIVOL_INVALID"],
    ],
    [
      "a registration on a cancelled date is to do again",
      {
        lines: [waiting("PSE", PAST, { dateCancelledAt: PAST })],
        needs: [need("PSE", { kind: "DATE_CANCELLED", at: PAST })],
      },
      ["REGISTER PSE"],
    ],
    [
      "a cancelled date that has passed waits for no result",
      {
        lines: [waiting("PSE", PAST, { dateCancelledAt: PAST })],
        alerts: [alert("RESULT_PENDING", "PSE")],
      },
      [],
    ],
  ])("%s", (_, input, expected) => {
    expect(told(input)).toEqual(expected);
  });

  it("only an old, coming or undated result to confirm is « À confirmer »", () => {
    const lines = [
      waiting("PSE", PAST, { result: "TO_CONFIRM" }),
      waiting("PSC", null, { result: "TO_CONFIRM" }),
      waiting("CRB", LATER),
    ];
    const items = handleItems(
      { lines, needs: [], alerts: [], core: [], companions: [], references: REFERENCES },
      TODAY,
    );
    expect(items.map((i) => i.kind === "VALIDATE" && [i.line.code, i.toConfirm])).toEqual([
      ["PSE", false],
      ["CRB", false],
      ["PSC", true],
    ]);
  });

  it("the training of two days is past after its last day", () => {
    const lines = [waiting("PSE", day("2026-12-28"), { lastDay: TODAY })];
    expect(told({ lines, alerts: [alert("B3_DUE")] })).toEqual(["ALERT B3_DUE", "VALIDATE PSE"]);
  });

  it("gives the reasons of « À inscrire », none for a core module", () => {
    const items = handleItems(
      {
        lines: [],
        needs: [need("PSE")],
        alerts: [],
        core: [coreModule("CRB", "MISSING")],
        companions: [],
        references: REFERENCES,
      },
      TODAY,
    );
    expect(items).toEqual([
      {
        kind: "REGISTER",
        referenceId: "ref-PSE",
        code: "PSE",
        label: "Formation PSE",
        reasons: [{ kind: "EXPIRED", at: day("2026-11-30") }],
      },
      {
        kind: "REGISTER",
        referenceId: "ref-CRB",
        code: "CRB",
        label: "Formation CRB",
        reasons: [],
      },
    ]);
  });
});

describe("a trainee", () => {
  it("a module gives one line, next to an old result to confirm", () => {
    expect(
      told({
        needs: [need("TCAS", { kind: "CORE_MODULE" })],
        core: [coreModule("TCAS", "MISSING")],
        lines: [line("TCAS", { result: "TO_CONFIRM", pending: true, date: null, lastDay: null })],
        alerts: [alert("CORE_INCOMPLETE")],
      }),
    ).toEqual(["REGISTER TCAS", "VALIDATE TCAS"]);
  });

  it("the PSE line keeps what is missing", () => {
    const missing = [{ kind: "GEAR" as const }];
    const [item] = handleItems(
      {
        lines: [],
        needs: [{ ...need("PSE"), blocked: missing }],
        alerts: [],
        core: [],
        companions: [],
        references: REFERENCES,
      },
      TODAY,
    );
    expect(item).toMatchObject({ kind: "REGISTER", code: "PSE", blocked: missing });
  });
});

describe("the common core of the PSE", () => {
  const modules = (opr: CoreModule["state"], ecg: CoreModule["state"]) => ({
    alerts: [alert("COMPANION_MISSING")],
    companions: [{ of: "PSE", modules: [coreModule("OPR", opr), coreModule("ECG", ecg)] }],
  });
  const companion = (code: string) => need(code, { kind: "COMPANION", of: "PSE" });

  it("is told by its modules, without the alert that says the same", () => {
    expect(
      told({ ...modules("MISSING", "MISSING"), needs: [companion("OPR"), companion("ECG")] }),
    ).toEqual(["REGISTER OPR", "REGISTER ECG"]);
    expect(
      told({
        ...modules("PLANNED", "HELD"),
        lines: [waiting("OPR", LATER)],
      }),
    ).toEqual(["VALIDATE OPR"]);
  });

  it("keeps the alert when a module cannot be registered", () => {
    expect(told({ ...modules("MISSING", "HELD") })).toEqual(["ALERT COMPANION_MISSING"]);
  });

  it("only for who holds the PSE", () => {
    const cores = (...lines: TrainingLine[]) =>
      companionCores({ PSE: ["OPR", "ECG"] }, lines, TODAY, 60);
    expect(cores()).toEqual([]);
    expect(cores(line("PSE", { expiresAt: PAST }))).toEqual([]);
    expect(cores(waiting("PSE", LATER), line("OPR"))).toEqual([]);
    expect(cores(line("PSE"), line("OPR"), waiting("ECG", LATER))).toEqual([
      {
        of: "PSE",
        modules: [
          { code: "OPR", state: "HELD", date: day("2026-01-10") },
          { code: "ECG", state: "PLANNED", date: LATER },
        ],
      },
    ]);
  });
});

describe("coreModules", () => {
  const CODES = ["CRB", "GQS", "TCAU"];
  const states = (lines: TrainingLine[]) =>
    coreModules(CODES, lines, TODAY, 60).map((m) => `${m.code} ${m.state}`);

  it("asks every module of everybody, in the order of the setting", () => {
    expect(states([])).toEqual(["CRB MISSING", "GQS MISSING", "TCAU MISSING"]);
    expect(states([line("GQS")])).toEqual(["CRB MISSING", "GQS HELD", "TCAU MISSING"]);
  });

  it.each<[string, TrainingLine[], CoreModule]>([
    ["valid", [line("CRB")], { code: "CRB", state: "HELD", date: day("2026-01-10") }],
    [
      "valid without a date",
      [line("CRB", { date: null })],
      { code: "CRB", state: "HELD", date: null },
    ],
    ["planned", [waiting("CRB", LATER)], { code: "CRB", state: "PLANNED", date: LATER }],
    ["expired", [line("CRB", { expiresAt: PAST })], { code: "CRB", state: "EXPIRED", date: PAST }],
    [
      "planned on a cancelled date",
      [waiting("CRB", LATER, { dateCancelledAt: PAST })],
      { code: "CRB", state: "MISSING", date: null },
    ],
    [
      "expired, planned again",
      [line("CRB", { expiresAt: PAST }), waiting("CRB", LATER)],
      { code: "CRB", state: "PLANNED", date: LATER },
    ],
    [
      "the day has passed, no result",
      [waiting("CRB", PAST)],
      { code: "CRB", state: "AWAITED", date: PAST },
    ],
    [
      "over two days, the last one today",
      [waiting("CRB", PAST, { lastDay: TODAY })],
      { code: "CRB", state: "PLANNED", date: PAST },
    ],
    [
      "expired, then the day has passed, no result",
      [line("CRB", { expiresAt: PAST }), waiting("CRB", PAST)],
      { code: "CRB", state: "AWAITED", date: PAST },
    ],
    [
      "failed since at a later date",
      [
        waiting("CRB", day("2026-11-10")),
        line("CRB", { result: "FAILED", date: PAST, lastDay: PAST }),
      ],
      { code: "CRB", state: "MISSING", date: null },
    ],
    [
      "a declared diploma waits for no result",
      [waiting("CRB", PAST, { result: "TO_CONFIRM" })],
      { code: "CRB", state: "MISSING", date: null },
    ],
    [
      "a dated pass wins over an undated one",
      [line("CRB", { date: null }), line("CRB", { expiresAt: PAST })],
      { code: "CRB", state: "EXPIRED", date: PAST },
    ],
    [
      "cancelled",
      [line("CRB", { cancelled: true })],
      { code: "CRB", state: "MISSING", date: null },
    ],
  ])("%s", (_, lines, expected) => {
    expect(coreModules(["CRB"], lines, TODAY, 60)).toEqual([expected]);
  });
});

describe("« Peut faire »: what she does on the ground, not the courses she followed", () => {
  const skill = (code: string, label = code) => ({ code, label });
  const codes = (trainings: string[], functions: string[] = []) =>
    canDo(
      trainings.map((c) => skill(c)),
      functions.map((c) => skill(c)),
    ).map((s) => s.code);

  it("keeps the PSE, the OPR, the right to teach and every function", () => {
    expect(codes(["PSE", "OPR"], ["CI", "CHEF_PAPS", "NOUVELLE"])).toEqual([
      "PSE",
      "OPR",
      "CI",
      "CHEF_PAPS",
      "NOUVELLE",
    ]);
    const teach = ["FPSE", "FPSC", "I_GQS", "I_IPS", "I_IPSEN", "ASSIST_FORM"];
    expect(codes(teach)).toEqual(teach);
  });

  it("leaves out the courses, the common core, and a training added later", () => {
    const left = ["FCPSE", "FCFPSE", "FCCI", "F_CI", "F_CH", "TCEO", "PSC"];
    expect(codes([...left, "CRB", "GQS", "TCAU", "TCAS", "NOUVELLE"])).toEqual([]);
  });

  it("the ECG reads « PSE en réseau », beside the PSE, and only with one", () => {
    const seen = canDo(
      ["PSE", "OPR", "ECG"].map((c) => skill(c)),
      [],
    );
    expect(seen.map((s) => s.label)).toEqual(["PSE", "PSE en réseau", "OPR"]);
    expect(codes(["ECG", "PSE1", "PSE2"])).toEqual(["PSE1", "PSE2", "PSE_RESEAU"]);
    expect(codes(["ECG", "OPR"])).toEqual(["OPR"]);
    // The PSE first, whatever the order of the list.
    expect(codes(["OPR", "ECG", "PSE"])).toEqual(["PSE", "PSE_RESEAU", "OPR"]);
  });
});
