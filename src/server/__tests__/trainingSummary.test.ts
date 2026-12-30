import { describe, expect, it } from "vitest";
import {
  deadlineCounts,
  directorySummary,
  isHeld,
  qualificationsOf,
  type SummaryRecord,
} from "../trainingSummary";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-05");
const record = (over: Partial<SummaryRecord>): SummaryRecord => ({
  referenceId: "pse",
  code: "PSE",
  label: "PSE",
  category: "FORMATION_IS",
  sortOrder: 1,
  result: "PASSED",
  date: d("2025-01-01"),
  expiresAt: null,
  cancelledAt: null,
  ...over,
});

it("a yearly course that is due is neither held nor over, and an old one made up for is left out", () => {
  const F_CI = record({ code: "F_CI", referenceId: "f_ci", sortOrder: 3, date: d("2023-05-04") });
  const fcci = record({
    code: "FCCI",
    referenceId: "fcci",
    sortOrder: 20,
    date: d("2025-03-01"),
    expiresAt: d("2025-12-31"),
  });
  const states = (...records: SummaryRecord[]) => qualificationsOf(records, day, 60, [fcci]);
  for (const due of [states(F_CI), states(F_CI, fcci)]) {
    expect(due.map((q) => [q.code, isHeld(q), q.due])).toEqual([
      ["F_CI", true, false],
      ["FCCI", false, true],
    ]);
    expect(deadlineCounts(due)).toEqual({ ok: 1, soon: 0, expired: 0, none: 0 });
  }
  expect(states({ ...F_CI, date: d("2026-02-01") }, fcci).map((q) => q.code)).toEqual(["F_CI"]);
  // The FCCI made inactive: not among the items asked for, so nothing to do.
  expect(qualificationsOf([F_CI, fcci], day, 60).map((q) => q.code)).toEqual(["F_CI"]);
});

describe("qualificationsOf", () => {
  it("keeps the latest known expiry of a reference (a renewal replaces the old one)", () => {
    const [pse] = qualificationsOf(
      [record({ expiresAt: d("2025-12-31") }), record({ expiresAt: d("2026-12-31") })],
      day,
      60,
    );
    expect(pse).toMatchObject({ code: "PSE", deadline: "soon" });
    expect(pse?.expiresAt?.toISOString().slice(0, 10)).toBe("2026-12-31");
  });

  it("the most recent dated pass decides, whatever the expiry of the others", () => {
    const [pse] = qualificationsOf(
      [
        record({ date: d("2024-01-10"), expiresAt: d("2026-01-10") }),
        record({ date: d("2020-01-10"), expiresAt: d("2030-01-10") }),
        record({ date: null }),
      ],
      day,
      60,
    );
    expect(pse).toMatchObject({
      obtainedAt: d("2024-01-10"),
      expiresAt: d("2026-01-10"),
      deadline: "expired",
    });
  });

  it("a known expiry is told, even of an undated pass", () => {
    const deadline = (expiresAt: Date) =>
      qualificationsOf([record({ date: null, expiresAt })], day, 60)[0]?.deadline;
    expect(deadline(d("2026-12-01"))).toBe("soon");
    expect(deadline(d("2026-01-01"))).toBe("expired");
  });

  it("ignores failed and cancelled records, and orders by the reference list", () => {
    const states = qualificationsOf(
      [
        record({ referenceId: "tcau", code: "TCAU", sortOrder: 9 }),
        record({ result: "FAILED" }),
        record({ referenceId: "gqs", code: "GQS", sortOrder: 7, cancelledAt: new Date() }),
        record({ referenceId: "crb", code: "CRB", sortOrder: 8 }),
      ],
      day,
      60,
    );
    expect(states.map((s) => s.code)).toEqual(["CRB", "TCAU"]);
  });

  it("marks an unknown expiry « sans date »", () => {
    expect(qualificationsOf([record({ date: null })], day, 60)[0]?.deadline).toBe("none");
  });
});

describe("directorySummary and deadlineCounts", () => {
  const states = qualificationsOf(
    [
      record({ referenceId: "a", code: "A", sortOrder: 1, expiresAt: d("2026-01-01") }),
      record({ referenceId: "b", code: "B", sortOrder: 2, expiresAt: d("2026-12-01") }),
      record({ referenceId: "c", code: "C", sortOrder: 3 }),
      record({ referenceId: "e", code: "E", sortOrder: 4, expiresAt: d("2030-01-01") }),
      record({ referenceId: "f", code: "F", sortOrder: 5 }),
      record({ referenceId: "g", code: "G", sortOrder: 6 }),
    ],
    day,
    60,
  );

  it("shows three valid qualifications, « +N », and the most urgent deadline", () => {
    const summary = directorySummary(states);
    expect(summary.qualifications).toEqual(["B", "C", "E"]);
    expect(summary.extra).toBe(2);
    expect(summary.next).toMatchObject({ code: "A", deadline: "expired" });
  });

  it("counts each class", () => {
    // C, F and G are dated without expiry: permanent, so up to date.
    expect(deadlineCounts(states)).toEqual({ ok: 4, soon: 1, expired: 1, none: 0 });
  });

  it("has no deadline without dated qualifications", () => {
    expect(directorySummary([]).next).toBeNull();
  });
});

describe("FCPSE and FCFPSE", () => {
  const pse = record({ date: null });
  const fcpse = record({
    referenceId: "fcpse",
    code: "FCPSE",
    sortOrder: 2,
    date: d("2025-03-01"),
    expiresAt: d("2025-12-31"),
  });
  const fcfpse = record({
    referenceId: "fcfpse",
    code: "FCFPSE",
    sortOrder: 28,
    date: d("2026-05-01"),
    expiresAt: d("2027-12-31"),
  });
  const items = [{ ...fcpse, label: "Formation continue PSE" }];
  const of = (...records: SummaryRecord[]) => qualificationsOf(records, day, 60, items);

  it("shows the FCPSE held through the FCFPSE, counted and chased once", () => {
    for (const states of [of(pse, fcfpse), of(pse, fcpse, fcfpse)]) {
      expect(states.map((s) => `${s.code} ${s.deadline} ${s.via ?? "own"}`)).toEqual([
        "PSE none own",
        "FCPSE ok FCFPSE",
        "FCFPSE ok own",
      ]);
      expect(states[1]).toMatchObject({ obtainedAt: d("2026-05-01"), expiresAt: d("2027-12-31") });
      expect(deadlineCounts(states)).toEqual({ ok: 1, soon: 0, expired: 0, none: 1 });
      expect(directorySummary(states).next).toMatchObject({ code: "FCFPSE" });
    }
  });

  it("without a PSE: done, on its day, neither held nor late", () => {
    const states = of(fcpse);
    expect(states).toMatchObject([
      { code: "FCPSE", withoutBase: true, obtainedAt: d("2025-03-01"), expiresAt: null },
    ]);
    expect(deadlineCounts(states)).toEqual({ ok: 0, soon: 0, expired: 0, none: 0 });
    expect(directorySummary(states)).toEqual({ qualifications: [], extra: 0, next: null });
  });
});
