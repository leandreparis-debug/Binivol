import { describe, expect, it } from "vitest";
import {
  functionState,
  heldState,
  heldStates,
  trainingState,
  type RecordFact,
} from "../qualification";

const day = new Date("2026-11-06T00:00:00.000Z");
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const rec = (over: Partial<RecordFact>): RecordFact => ({
  result: "PASSED",
  date: d("2025-03-01"),
  expiresAt: null,
  cancelledAt: null,
  ...over,
});

describe("training state (one per person and reference)", () => {
  it.each([
    ["nothing", [], "NONE"],
    ["passed, no expiry", [rec({})], "VALID"],
    ["passed, expires in 90 days", [rec({ expiresAt: d("2027-02-04") })], "VALID"],
    ["passed, expires in 30 days", [rec({ expiresAt: d("2026-12-06") })], "EXPIRING"],
    ["passed, expired", [rec({ expiresAt: d("2026-11-05") })], "EXPIRED"],
    ["passed, date unknown", [rec({ date: null })], "VALID_UNDATED"],
    [
      "registered to a future session",
      [rec({ result: "REGISTERED", date: d("2026-12-01") })],
      "REGISTERED",
    ],
    ["to confirm", [rec({ result: "TO_CONFIRM" })], "TO_CONFIRM"],
    ["failed only", [rec({ result: "FAILED" })], "NONE"],
  ] as const)("%s → %s", (_name, records, expected) => {
    expect(trainingState(records, day, 60).status).toBe(expected);
  });

  it("an undated pass with a known past expiry is expired", () => {
    const undated = (expiresAt: Date | null) => rec({ date: null, expiresAt });
    const status = (...records: RecordFact[]) => trainingState(records, day, 60).status;
    expect(trainingState([undated(d("2026-11-05"))], day, 60)).toMatchObject({
      status: "EXPIRED",
      obtainedAt: null,
      expiresAt: d("2026-11-05"),
    });
    // The last valid day and a near expiry: still valid, date unknown.
    expect(status(undated(d("2026-11-06")))).toBe("VALID_UNDATED");
    expect(status(undated(d("2026-12-06")))).toBe("VALID_UNDATED");
    // Another undated pass still valid counts, whatever the order.
    expect(status(undated(d("2026-11-05")), undated(null))).toBe("VALID_UNDATED");
    expect(status(undated(null), undated(d("2026-11-05")))).toBe("VALID_UNDATED");
    // The same checks as for a dated one come first.
    const next = rec({ result: "REGISTERED", date: d("2026-12-01") });
    expect(status(undated(d("2026-11-05")), next)).toBe("REGISTERED");
    const pending = rec({ result: "TO_CONFIRM", date: null });
    expect(status(undated(d("2026-11-05")), pending)).toBe("TO_CONFIRM");
  });

  it("ignores cancelled lines", () => {
    const cancelled = rec({ cancelledAt: new Date() });
    expect(trainingState([cancelled], day, 60).status).toBe("NONE");
  });

  it("the most recent pass wins: an old expired one does not hide a renewal", () => {
    const old = rec({ date: d("2024-01-10"), expiresAt: d("2024-12-31") });
    const renewed = rec({ date: d("2026-02-10"), expiresAt: d("2026-12-31") });
    const state = trainingState([old, renewed], day, 30);
    expect(state).toMatchObject({ status: "VALID", obtainedAt: d("2026-02-10") });
    // A renewal that expired more recently than an undated pass: the dated one counts first.
    expect(trainingState([rec({ date: null }), old], day, 30).status).toBe("EXPIRED");
  });

  it("31/12 rule: obtained in 2026, still valid on 06/11, expiring within 60 days", () => {
    expect(
      trainingState([rec({ date: d("2026-01-20"), expiresAt: d("2026-12-31") })], day, 60).status,
    ).toBe("EXPIRING");
  });

  it("a registration to a past session is a result to report", () => {
    const state = trainingState(
      [rec({ result: "REGISTERED", date: null, sessionStart: d("2026-10-01") })],
      day,
      60,
    );
    expect(state).toMatchObject({ status: "REGISTERED", pendingResult: true });
    expect(trainingState([rec({})], day, 60).pendingResult).toBe(false);
  });

  it("an expired pass with a renewal planned shows the registration", () => {
    const expired = rec({ expiresAt: d("2026-01-01") });
    const planned = rec({ result: "REGISTERED", date: d("2026-12-10") });
    expect(trainingState([expired, planned], day, 60).status).toBe("REGISTERED");
  });
});

describe("FCPSE held through an FCFPSE", () => {
  const fcpse = rec({ date: d("2026-03-01"), expiresAt: d("2026-12-31") });
  const fcfpse = rec({ date: d("2026-05-01"), expiresAt: d("2027-12-31") });
  const undated = (expiresAt: Date | null = null) => rec({ date: null, expiresAt });
  const planned = rec({ result: "REGISTERED", date: d("2026-12-01") });
  const told = (own: RecordFact[], other: RecordFact[], code = "FCPSE") => {
    const lines = new Map([
      ["PSE", [rec({})]],
      ["FCPSE", own],
      ["FCFPSE", other],
    ]);
    const state = heldState(code, (c) => lines.get(c) ?? [], day, 60);
    const until = state.expiresAt?.toISOString().slice(0, 10) ?? "-";
    return `${state.status} ${until} ${state.via ?? "own"}`;
  };

  it.each<[string, RecordFact[], RecordFact[], string]>([
    ["the FCPSE alone", [fcpse], [], "EXPIRING 2026-12-31 own"],
    ["the FCFPSE alone", [], [fcfpse], "VALID 2027-12-31 FCFPSE"],
    ["both: the best date", [fcpse], [fcfpse], "VALID 2027-12-31 FCFPSE"],
    [
      "both: its own date when it is the best",
      [rec({ expiresAt: d("2027-12-31") })],
      [rec({ expiresAt: d("2026-12-31") })],
      "VALID 2027-12-31 own",
    ],
    [
      "an old FCPSE does not hide the FCFPSE",
      [rec({ date: d("2024-01-01"), expiresAt: d("2024-12-31") })],
      [fcfpse],
      "VALID 2027-12-31 FCFPSE",
    ],
    [
      "both over: the FCFPSE is the one to renew",
      [rec({ date: d("2023-01-01"), expiresAt: d("2023-12-31") })],
      [rec({ date: d("2024-01-01"), expiresAt: d("2025-12-31") })],
      "EXPIRED 2025-12-31 FCFPSE",
    ],
    ["failed", [fcpse], [rec({ result: "FAILED" })], "EXPIRING 2026-12-31 own"],
    ["absent", [], [rec({ result: "ABSENT" })], "NONE - own"],
    ["cancelled", [], [{ ...fcfpse, cancelledAt: day }], "NONE - own"],
    ["planned: not held yet", [], [planned], "REGISTERED - FCFPSE"],
    ["planned: the FCPSE keeps its date", [fcpse], [planned], "EXPIRING 2026-12-31 own"],
    ["to confirm: not held yet", [], [rec({ result: "TO_CONFIRM" })], "TO_CONFIRM - FCFPSE"],
    ["undated, nothing dated", [], [undated()], "VALID_UNDATED - FCFPSE"],
    ["undated: the dated FCPSE wins", [fcpse], [undated()], "EXPIRING 2026-12-31 own"],
    [
      "undated: a dated FCPSE that is over wins too",
      [rec({ expiresAt: d("2025-12-31") })],
      [undated()],
      "EXPIRED 2025-12-31 own",
    ],
  ])("%s", (_, own, other, expected) => {
    expect(told(own, other)).toBe(expected);
  });

  it("an FCPSE never counts as an FCFPSE", () => {
    expect(told([fcpse], [], "FCFPSE")).toBe("NONE - own");
  });

  it("lists the FCPSE held through the FCFPSE, not once it is over", () => {
    const listed = (line: RecordFact) => [
      ...heldStates(
        new Map([
          ["PSE", [rec({})]],
          ["FCFPSE", [line]],
        ]),
        day,
        60,
      ).keys(),
    ];
    expect(listed(fcfpse)).toEqual(["PSE", "FCFPSE", "FCPSE"]);
    expect(listed(rec({ expiresAt: d("2025-12-31") }))).toEqual(["PSE", "FCFPSE"]);
  });
});

describe("an FCPSE keeps a PSE alive: no deadline without one", () => {
  const soon = rec({ date: d("2026-03-01"), expiresAt: d("2026-12-31") });
  const over = rec({ date: d("2024-03-01"), expiresAt: d("2024-12-31") });
  const planned = rec({ result: "REGISTERED", date: d("2026-12-01") });
  const state = (lines: Record<string, RecordFact[]>, code = "FCPSE") => {
    const found = heldState(code, (c) => lines[c] ?? [], day, 60);
    return `${found.status} ${found.expiresAt?.toISOString().slice(0, 10) ?? "-"}`;
  };

  it.each<[string, Record<string, RecordFact[]>, string]>([
    ["no PSE", { FCPSE: [soon] }, "WITHOUT_BASE -"],
    ["no PSE, the FCPSE is over", { FCPSE: [over] }, "WITHOUT_BASE -"],
    ["no PSE, through the FCFPSE", { FCFPSE: [soon] }, "WITHOUT_BASE -"],
    ["no PSE, FCPSE undated", { FCPSE: [rec({ date: null })] }, "WITHOUT_BASE -"],
    ["PSE planned only", { FCPSE: [soon], PSE: [planned] }, "WITHOUT_BASE -"],
    ["PSE to confirm", { FCPSE: [soon], PSE: [rec({ result: "TO_CONFIRM" })] }, "WITHOUT_BASE -"],
    ["PSE failed", { FCPSE: [soon], PSE: [rec({ result: "FAILED" })] }, "WITHOUT_BASE -"],
    ["PSE cancelled", { FCPSE: [soon], PSE: [rec({ cancelledAt: day })] }, "WITHOUT_BASE -"],
    ["PSE dated", { FCPSE: [soon], PSE: [rec({})] }, "EXPIRING 2026-12-31"],
    ["PSE undated", { FCPSE: [soon], PSE: [rec({ date: null })] }, "EXPIRING 2026-12-31"],
    ["PSE1", { FCPSE: [soon], PSE1: [rec({})] }, "EXPIRING 2026-12-31"],
    ["PSE2", { FCPSE: [over], PSE2: [rec({ date: null })] }, "EXPIRED 2024-12-31"],
    [
      "a PSE that has an end, and is over: the FCPSE is still to renew",
      { FCPSE: [over], PSE: [rec({ expiresAt: d("2025-01-01") })] },
      "EXPIRED 2024-12-31",
    ],
    ["FCPSE only planned, no PSE", { FCPSE: [planned] }, "REGISTERED -"],
    ["FCPSE over, planned again, no PSE", { FCPSE: [over, planned] }, "REGISTERED -"],
    ["nothing", {}, "NONE -"],
  ])("%s", (_, lines, expected) => {
    expect(state(lines)).toBe(expected);
  });

  it("the same for the FCFPSE, and for no other training", () => {
    expect(state({ FCFPSE: [soon] }, "FCFPSE")).toBe("WITHOUT_BASE -");
    expect(state({ FPSE: [soon] }, "FPSE")).toBe("EXPIRING 2026-12-31");
  });

  it("keeps the day it was done, and is listed once", () => {
    const states = heldStates(new Map([["FCFPSE", [soon]]]), day, 60);
    expect([...states.keys()]).toEqual(["FCFPSE"]);
    expect(states.get("FCFPSE")).toMatchObject({ obtainedAt: d("2026-03-01"), via: null });
  });
});

describe("function state", () => {
  it("active, ended, cancelled, none", () => {
    expect(
      functionState([{ startDate: d("2025-01-01"), endDate: null, cancelledAt: null }], day).status,
    ).toBe("FUNCTION_ACTIVE");
    expect(functionState([{ startDate: null, endDate: null, cancelledAt: null }], day).status).toBe(
      "FUNCTION_ACTIVE",
    );
    expect(
      functionState(
        [{ startDate: d("2024-01-01"), endDate: d("2025-01-01"), cancelledAt: null }],
        day,
      ).status,
    ).toBe("FUNCTION_ENDED");
    expect(
      functionState([{ startDate: d("2025-01-01"), endDate: null, cancelledAt: new Date() }], day)
        .status,
    ).toBe("NONE");
    expect(
      functionState([{ startDate: d("2027-01-01"), endDate: null, cancelledAt: null }], day).status,
    ).toBe("NONE");
  });
});

describe("the F_CI asks for an FCCI every year", () => {
  const due = (lines: Record<string, RecordFact[]>, on = day) =>
    heldState("FCCI", (code) => lines[code] ?? [], on, 60);
  const F_CI = [rec({ date: d("2023-05-04") })];
  const undated = [rec({ date: null })];
  const fcci = (year: number, over: Partial<RecordFact> = {}) =>
    rec({
      date: d(`${String(year)}-03-01`),
      expiresAt: d(`${String(year)}-12-31`),
      ...over,
    });

  it.each<[string, Record<string, RecordFact[]>, string]>([
    ["an F_CI of another year", { F_CI }, "DUE"],
    ["an F_CI without a date", { F_CI: undated }, "DUE"],
    ["an F_CI that is over", { F_CI: [rec({ expiresAt: d("2024-12-31") })] }, "DUE"],
    ["an F_CI of this year", { F_CI: [rec({ date: d("2026-01-01") })] }, "NONE"],
    ["the FCCI of this year", { F_CI, FCCI: [fcci(2026)] }, "EXPIRING"],
    ["the FCCI of last year", { F_CI, FCCI: [fcci(2025)] }, "DUE"],
    [
      "an old FCCI, the F_CI done again this year",
      { F_CI: [...F_CI, rec({ date: d("2026-02-01") })], FCCI: [fcci(2025)] },
      "NONE",
    ],
    ["an FCCI she failed", { F_CI, FCCI: [fcci(2026, { result: "FAILED" })] }, "DUE"],
    ["an FCCI cancelled", { F_CI, FCCI: [fcci(2026, { cancelledAt: day })] }, "DUE"],
    [
      "a date taken",
      { F_CI, FCCI: [rec({ result: "REGISTERED", date: d("2026-12-01") })] },
      "REGISTERED",
    ],
    ["no F_CI", { FCCI: [fcci(2026)] }, "WITHOUT_BASE"],
    ["an F_CI only planned", { F_CI: [rec({ result: "REGISTERED" })] }, "NONE"],
    ["nothing", {}, "NONE"],
  ])("%s: %s", (_, lines, expected) => {
    expect(due(lines).status).toBe(expected);
  });

  it("starts on 1 January of the next year", () => {
    const lines = { F_CI: [rec({ date: d("2026-12-31") })] };
    expect(due(lines, d("2026-12-31")).status).toBe("NONE");
    expect(due(lines, d("2027-01-01")).status).toBe("DUE");
  });

  it("is listed without any line of the FCCI; the F_CI stays held", () => {
    const states = heldStates(new Map([["F_CI", F_CI]]), day, 60);
    expect(states.get("FCCI")).toMatchObject({ status: "DUE", expiresAt: null });
    expect(states.get("F_CI")?.status).toBe("VALID");
  });

  it("nothing of the kind for the PSE: nobody is asked for a first FCPSE", () => {
    const states = heldStates(new Map([["PSE", F_CI]]), day, 60);
    expect(states.has("FCPSE")).toBe(false);
  });
});
