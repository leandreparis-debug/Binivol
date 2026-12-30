import { describe, expect, it } from "vitest";
import {
  coreCodesFor,
  missingNames,
  pseRefusal,
  traineeSteps,
  type StepRecord,
  type TraineeInput,
  type TraineePost,
} from "../trainees";

const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = at("2026-11-04");
const PAST = at("2026-10-01");
const SOON = at("2026-11-20");

let n = 0;
const record = (data: Partial<StepRecord> = {}): StepRecord => {
  n += 1;
  return {
    id: `r${String(n)}`,
    result: "PASSED",
    date: PAST,
    expiresAt: null,
    cancelledAt: null,
    session: null,
    ...data,
  };
};
const session = (startDate: Date, data: Partial<NonNullable<StepRecord["session"]>> = {}) => ({
  id: "s1",
  startDate,
  endDate: null,
  cancelledAt: null,
  ...data,
});
const moduleLine = (code: string, records: StepRecord[] = [record()], active = true) => ({
  referenceId: `ref_${code}`,
  code,
  label: `Libellé ${code}`,
  active,
  records,
});
const post = (data: Partial<TraineePost> = {}, mission: Partial<TraineePost["mission"]> = {}) => ({
  state: "PRESENT" as const,
  role: "TRAINEE" as const,
  removedAt: null,
  ...data,
  mission: {
    id: "m1",
    type: "POSTE" as const,
    name: "Poste fictif",
    date: PAST,
    cancelledAt: null,
    ...mission,
  },
});
/** Everything done, no PSE yet. */
const input = (data: Partial<TraineeInput> = {}): TraineeInput => ({
  modules: ["CRB", "GQS", "TCAU", "TCAS"].map((code) => moduleLine(code)),
  arrivalOpen: false,
  gearPlannedOn: null,
  gearDoneOn: PAST,
  posts: [post()],
  pse: [],
  ...data,
});
const moduleOf = (records: StepRecord[]) =>
  traineeSteps(input({ modules: [moduleLine("TCAS", records)] }), day).modules[0];

describe("modules", () => {
  it("waits for a result after the last day, not the first", () => {
    const course = (endDate: Date) =>
      moduleOf([record({ result: "REGISTERED", date: PAST, session: session(PAST, { endDate }) })]);
    expect(course(day)).toMatchObject({ state: "PLANNED", on: PAST, awaitsResult: false });
    expect(course(at("2026-11-03"))).toMatchObject({ state: "PLANNED", awaitsResult: true });
  });

  it("gives the line that waits for a result, for « Valider »", () => {
    const waiting = record({ result: "REGISTERED", date: SOON });
    const declared = record({ result: "TO_CONFIRM" });
    expect(moduleOf([record(), waiting])?.recordId).toBeNull();
    expect(moduleOf([waiting])?.recordId).toBe(waiting.id);
    expect(moduleOf([declared])?.recordId).toBe(declared.id);
    expect(moduleOf([])?.recordId).toBeNull();
  });

  it("dated module counts, undated, failed, absent, expired and cancelled do not", () => {
    expect(moduleOf([record({ result: "REGISTERED", date: SOON })])).toMatchObject({
      state: "PLANNED",
      on: SOON,
    });
    expect(
      moduleOf([record({ result: "TO_CONFIRM", date: null, session: session(SOON) })]),
    ).toMatchObject({ state: "PLANNED", on: SOON });
    for (const records of [
      [],
      [record({ result: "REGISTERED", date: null })],
      [
        record({
          result: "TO_CONFIRM",
          date: SOON,
          session: session(SOON, { cancelledAt: PAST }),
        }),
      ],
      [record({ result: "FAILED" })],
      [record({ result: "ABSENT" })],
      [record({ expiresAt: at("2026-11-03") })],
      [record({ cancelledAt: PAST })],
      [record({ result: "REGISTERED", date: SOON, cancelledAt: PAST })],
      [record({ result: "REGISTERED", date: SOON, session: session(SOON, { cancelledAt: PAST }) })],
    ])
      expect(moduleOf(records)).toMatchObject({ state: "MISSING", on: null });
  });

  it("a valid pass is done up to its last day, even undated", () => {
    expect(moduleOf([record({ expiresAt: day })])).toMatchObject({ state: "DONE", on: PAST });
    expect(moduleOf([record({ date: null })])).toMatchObject({ state: "DONE", on: null });
  });

  it("an expired module registered again counts", () => {
    expect(
      moduleOf([
        record({ expiresAt: at("2026-11-03") }),
        record({ result: "REGISTERED", date: SOON }),
      ]),
    ).toMatchObject({ state: "PLANNED", on: SOON });
  });

  it("past date awaiting its result counts, a coming date is shown first", () => {
    const waiting = record({ result: "REGISTERED", date: PAST });
    expect(moduleOf([waiting])).toMatchObject({ state: "PLANNED", on: PAST });
    expect(moduleOf([waiting, record({ result: "REGISTERED", date: SOON })])).toMatchObject({
      on: SOON,
    });
  });

  it("a declared diploma is to confirm, and still missing", () => {
    const declared = record({ result: "TO_CONFIRM", date: PAST });
    expect(moduleOf([declared])).toMatchObject({ state: "TO_CONFIRM", on: PAST });
    expect(moduleOf([record({ result: "TO_CONFIRM", date: null })])).toMatchObject({
      state: "TO_CONFIRM",
      on: null,
    });
    const steps = traineeSteps(input({ modules: [moduleLine("TCAS", [declared])] }), day);
    expect(steps.missing).toMatchObject([{ kind: "MODULE", code: "TCAS" }]);
    expect(steps).toMatchObject({ ready: false, next: "MODULE" });
    // Once dated, she no longer needs it; expired, it is worth nothing; cancelled neither.
    expect(moduleOf([declared, record({ result: "REGISTERED", date: SOON })])).toMatchObject({
      state: "PLANNED",
    });
    for (const data of [{ expiresAt: at("2026-11-03") }, { cancelledAt: PAST }])
      expect(moduleOf([{ ...declared, ...data }])).toMatchObject({ state: "MISSING", on: null });
  });

  it("a past line without a result does not count after a later failure or absence", () => {
    const waiting = record({ result: "REGISTERED", date: at("2026-09-01") });
    for (const result of ["FAILED", "ABSENT"] as const) {
      expect(moduleOf([waiting, record({ result })])).toMatchObject({ state: "MISSING" });
      // An older one, or a cancelled one, takes nothing away.
      expect(moduleOf([waiting, record({ result, date: at("2026-08-01") })])).toMatchObject({
        state: "PLANNED",
      });
      expect(moduleOf([waiting, record({ result, cancelledAt: PAST })])).toMatchObject({
        state: "PLANNED",
      });
    }
    // A coming date stands whatever came before.
    expect(
      moduleOf([record({ result: "FAILED" }), record({ result: "REGISTERED", date: SOON })]),
    ).toMatchObject({ state: "PLANNED", on: SOON });
  });

  it("GQS is a module of a trainee", () => {
    expect(coreCodesFor(["CRB", "GQS"], true)).toEqual(["CRB", "GQS"]);
    const steps = traineeSteps(input({ modules: [moduleLine("CRB"), moduleLine("GQS", [])] }), day);
    expect(steps.missing).toEqual([
      { kind: "MODULE", referenceId: "ref_GQS", code: "GQS", label: "Libellé GQS" },
    ]);
    expect(steps.ready).toBe(false);
  });

  it("inactive reference ignored", () => {
    const steps = traineeSteps(
      input({ modules: [moduleLine("CRB"), moduleLine("GQS", [], false)] }),
      day,
    );
    expect(steps.modules.map((m) => m.code)).toEqual(["CRB"]);
    expect(steps.ready).toBe(true);
  });
});

describe("gear", () => {
  it("done wins over planned; planned is still missing", () => {
    expect(traineeSteps(input({ gearPlannedOn: SOON }), day).gear).toEqual({
      state: "DONE",
      on: PAST,
    });
    const planned = traineeSteps(input({ gearDoneOn: null, gearPlannedOn: SOON }), day);
    expect(planned.gear).toEqual({ state: "PLANNED", on: SOON });
    expect(planned.missing).toEqual([{ kind: "GEAR" }]);
    expect(traineeSteps(input({ gearDoneOn: null }), day).gear).toEqual({
      state: "MISSING",
      on: null,
    });
  });
});

describe("post", () => {
  const stateOf = (posts: TraineePost[]) => traineeSteps(input({ posts }), day).post.state;

  it("present as a trainee is done, on the day itself too", () => {
    expect(traineeSteps(input(), day).post).toEqual({
      state: "DONE",
      on: PAST,
      missionId: "m1",
      name: "Poste fictif",
    });
    expect(stateOf([post({}, { date: day })])).toBe("DONE");
  });

  it("volunteer role on a post does not count", () => {
    expect(stateOf([post({ role: "VOLUNTEER" })])).toBe("MISSING");
    expect(stateOf([post({ role: "VOLUNTEER", state: "REGISTERED" }, { date: SOON })])).toBe(
      "MISSING",
    );
  });

  it("cancelled mission does not count", () => {
    expect(stateOf([post({}, { cancelledAt: PAST })])).toBe("MISSING");
    expect(stateOf([post({ state: "REGISTERED" }, { date: SOON, cancelledAt: PAST })])).toBe(
      "MISSING",
    );
  });

  it("another type, an absence, a removed line and a past registration do not count", () => {
    for (const line of [
      post({}, { type: "RESEAU" }),
      post({ state: "ABSENT" }),
      post({ removedAt: PAST }),
      post({ state: "REGISTERED" }, { date: PAST }),
      post({}, { date: SOON }),
    ])
      expect(stateOf([line])).toBe("MISSING");
  });

  it("a past registration waits for its presence: no other post to find before", () => {
    const steps = (posts: TraineePost[]) => traineeSteps(input({ posts }), day);
    const awaiting = steps([post({ state: "REGISTERED" }, { date: PAST })]);
    expect(awaiting.post).toEqual({
      state: "MISSING",
      on: PAST,
      missionId: "m1",
      name: "Poste fictif",
      awaitsPresence: true,
    });
    expect(awaiting.missing).toEqual([{ kind: "POST" }]);
    expect(awaiting.next).toBe("VIEW");
    // Not a registration that waits for anything.
    for (const line of [
      post({ state: "ABSENT" }, { date: PAST }),
      post({ state: "REGISTERED", removedAt: PAST }, { date: PAST }),
      post({ state: "REGISTERED", role: "VOLUNTEER" }, { date: PAST }),
      post({ state: "REGISTERED" }, { date: PAST, cancelledAt: PAST }),
    ])
      expect(steps([line]).next).toBe("POST");
  });

  it("registered from today on is planned, the first one shown, and still missing", () => {
    const steps = traineeSteps(
      input({
        posts: [
          post({ state: "REGISTERED" }, { id: "m2", date: SOON }),
          post({ state: "REGISTERED" }, { id: "m1", date: day }),
        ],
      }),
      day,
    );
    expect(steps.post).toMatchObject({ state: "PLANNED", on: day, missionId: "m1" });
    expect(steps.missing).toEqual([{ kind: "POST" }]);
  });
});

describe("an arrival to finish", () => {
  it("comes before the PSE, not before the other steps", () => {
    expect(traineeSteps(input({ arrivalOpen: true }), day)).toMatchObject({
      missing: [{ kind: "ARRIVAL" }],
      ready: false,
      next: "ARRIVAL",
    });
    const start = input({ arrivalOpen: true, modules: [moduleLine("CRB", [])] });
    expect(traineeSteps(start, day)).toMatchObject({ next: "MODULE", ready: false });
    expect(traineeSteps(input({ arrivalOpen: true, gearDoneOn: null }), day).next).toBe("GEAR");
  });

  it("registered for the PSE already: its result, once the day is past", () => {
    const line = record({ result: "REGISTERED" });
    expect(traineeSteps(input({ arrivalOpen: true, pse: [line] }), day).next).toBe("PSE_RESULT");
  });
});

describe("PSE", () => {
  it("registered on a date that stands, its result awaited once the last day is past", () => {
    const registered = (startDate: Date, endDate: Date | null = null) =>
      traineeSteps(
        input({
          pse: [
            record({
              id: "pse",
              result: "REGISTERED",
              date: startDate,
              session: session(startDate, { id: "sp", endDate }),
            }),
          ],
        }),
        day,
      );
    expect(registered(SOON).pse).toEqual({
      state: "REGISTERED",
      on: SOON,
      recordId: "pse",
      sessionId: "sp",
      awaitsResult: false,
    });
    expect(registered(PAST, day).pse.awaitsResult).toBe(false);
    expect(registered(PAST).pse.awaitsResult).toBe(true);
  });

  it("a cancelled date, an undated line or a failure is no registration", () => {
    for (const line of [
      record({ result: "REGISTERED", date: SOON, session: session(SOON, { cancelledAt: PAST }) }),
      record({ result: "REGISTERED", date: null }),
      record({ result: "FAILED" }),
    ])
      expect(traineeSteps(input({ pse: [line] }), day).pse).toMatchObject({
        state: "MISSING",
        on: null,
      });
  });
});

describe("PSE declared or to confirm", () => {
  const pseOf = (line: StepRecord) => traineeSteps(input({ pse: [line] }), day);

  it("a declared PSE is no registration", () => {
    for (const date of [PAST, SOON, null])
      expect(pseOf(record({ result: "TO_CONFIRM", date }))).toMatchObject({
        pse: { state: "MISSING", recordId: null, awaitsResult: false },
        next: "PSE",
      });
  });

  it("to confirm on a date that stands is one", () => {
    const line = record({ result: "TO_CONFIRM", date: null, session: session(SOON) });
    expect(pseOf(line).pse).toMatchObject({ state: "REGISTERED", on: SOON });
  });
});

describe("next step", () => {
  const none = { modules: [moduleLine("CRB", [])], gearDoneOn: null, posts: [] };
  const pse = (date: Date) => [record({ result: "REGISTERED", date })];
  it.each<[string, Partial<TraineeInput>]>([
    ["MODULE", { ...none, pse: pse(PAST) }],
    ["GEAR", { ...none, modules: [moduleLine("CRB")], pse: pse(PAST) }],
    ["POST", { posts: [], pse: pse(PAST) }],
    ["PSE_RESULT", { pse: pse(PAST) }],
    ["PSE", {}],
    ["VIEW", { pse: pse(SOON) }],
    // Waiting for a day already chosen.
    ["VIEW", { gearDoneOn: null, gearPlannedOn: SOON, posts: [] }],
    ["VIEW", { posts: [post({ state: "REGISTERED" }, { date: SOON })] }],
  ])("next step follows the order: %s", (next, data) => {
    expect(traineeSteps(input(data), day).next).toBe(next);
  });
});

describe("texts of the refusal", () => {
  it("names who and what is missing", () => {
    const missing = [
      { kind: "MODULE" as const, referenceId: "a", code: "TCAS", label: "Module du tronc commun" },
      { kind: "MODULE" as const, referenceId: "b", code: "X_Y", label: "Module spécial" },
      { kind: "GEAR" as const },
      { kind: "POST" as const },
    ];
    expect(missingNames(missing)).toEqual([
      "TCAS",
      "Module spécial",
      "matériel",
      "poste de secours",
    ]);
    expect(
      pseRefusal([
        { personId: "1", name: "Louise", missing: missing.slice(2) },
        { personId: "2", name: "Noé", missing: [{ kind: "NIVOL" }] },
        { personId: "3", name: "Zoé", missing: [{ kind: "ARRIVAL" }] },
      ]),
    ).toBe(
      "Louise ne peut pas encore s'inscrire au PSE. Il manque : matériel, poste de secours. " +
        "Noé n'a pas encore son NIVOL. L'inscription au PSE vient après. " +
        "Zoé ne peut pas encore s'inscrire au PSE. Termine d'abord son arrivée.",
    );
  });
});
