// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { DbOrTx } from "@/server/db";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { personTrainings } from "../personProfile";

vi.mock("@/server/policy/can", () => ({
  authorize: vi.fn(),
  can: vi.fn(),
  personPageAccess: vi.fn(),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

it("tells which lines wait for « Valider », with the last day of their date", async () => {
  const line = (id: string, patch: object) => ({
    id,
    ref: id,
    referenceId: "t1",
    result: "REGISTERED",
    date: day("2026-12-12"),
    expiresAt: null,
    place: null,
    cancelledAt: null,
    createdAt: day("2026-01-01"),
    sessionId: null,
    session: null,
    reference: { active: true, code: "PSE", label: "PSE", category: "SECOURS", sortOrder: 1 },
    ...patch,
  });
  const rows = [
    line("two-days", {
      sessionId: "s1",
      session: { startDate: day("2026-12-12"), endDate: day("2026-12-13") },
    }),
    line("date-cancelled", {
      sessionId: "s2",
      session: { startDate: day("2027-01-12"), endDate: null, cancelledAt: day("2026-12-20") },
    }),
    line("imported", { result: "TO_CONFIRM" }),
    line("undated", { date: null }),
    line("cancelled", { cancelledAt: day("2026-12-01") }),
    line("passed", { result: "PASSED" }),
    line("absent", { result: "ABSENT" }),
  ];
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    referenceItem: { findMany: () => Promise.resolve([]) },
    trainingWish: { findMany: () => Promise.resolve([]) },
  } as unknown as DbOrTx;
  const { groups } = await personTrainings(
    db,
    {} as Actor,
    "p1",
    { status: "ACTIVE", archived: false } as PersonFacts,
    60,
    day("2026-12-29"),
  );
  expect(
    groups
      .flatMap((g) => g.lines)
      .map((l) => [l.id, l.pending, l.lastDay?.toISOString().slice(0, 10)]),
  ).toEqual([
    ["two-days", true, "2026-12-13"],
    ["date-cancelled", true, "2027-01-12"],
    ["imported", true, "2026-12-12"],
    ["undated", true, undefined],
    ["cancelled", false, "2026-12-12"],
    ["passed", false, "2026-12-12"],
    ["absent", false, "2026-12-12"],
  ]);
  expect(groups.flatMap((g) => g.lines).flatMap((l) => (l.dateCancelledAt ? [l.id] : []))).toEqual([
    "date-cancelled",
  ]);
});

it("a registration has the first day of its date, a result the day it was given", async () => {
  const session = { startDate: day("2026-12-12"), endDate: day("2026-12-13"), cancelledAt: null };
  const line = (id: string, patch: object) => ({
    id,
    ref: id,
    referenceId: "t1",
    result: "REGISTERED",
    date: null,
    expiresAt: null,
    place: null,
    cancelledAt: null,
    createdAt: day("2026-01-01"),
    sessionId: "s1",
    session,
    reference: { active: true, code: "PSE", label: "PSE", category: "SECOURS", sortOrder: 1 },
    ...patch,
  });
  const rows = [
    line("no-day-of-its-own", {}),
    line("moved-date", { date: day("2026-11-01"), result: "TO_CONFIRM" }),
    line("without-date", { sessionId: null, session: null, date: day("2026-11-01") }),
    line("passed", { result: "PASSED", date: day("2026-12-13") }),
  ];
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    referenceItem: { findMany: () => Promise.resolve([]) },
    trainingWish: { findMany: () => Promise.resolve([]) },
  } as unknown as DbOrTx;
  const facts = { status: "ACTIVE", archived: false } as PersonFacts;
  const { groups } = await personTrainings(db, {} as Actor, "p1", facts, 60, day("2026-12-29"));
  expect(
    groups.flatMap((g) => g.lines).map((l) => [l.id, l.date?.toISOString().slice(0, 10)]),
  ).toEqual([
    ["no-day-of-its-own", "2026-12-12"],
    ["moved-date", "2026-12-12"],
    ["without-date", "2026-11-01"],
    ["passed", "2026-12-13"],
  ]);
});

it("says whether a failure or an absence puts the person back in « À inscrire »", async () => {
  const record = (id: string, code: string, patch: object) => ({
    id,
    ref: id,
    referenceId: code,
    result: "REGISTERED",
    date: day("2026-12-12"),
    expiresAt: null,
    place: null,
    cancelledAt: null,
    createdAt: day("2026-01-01"),
    sessionId: null,
    session: null,
    reference: { active: true, code, label: code, category: "SECOURS", sortOrder: 1 },
    ...patch,
  });
  const rows = [
    record("recent", "A", {}),
    record("old", "B", { date: day("2025-12-01") }),
    record("old-with-request", "C", { date: day("2025-12-01") }),
    record("undated", "D", { date: null }),
    record("registered-twice", "E", {}),
    record("next", "E", { date: day("2027-02-01") }),
    record("retired-training", "F", {
      reference: { active: false, code: "F", label: "F", category: "SECOURS", sortOrder: 1 },
    }),
  ];
  const wish = {
    id: "w1",
    referenceId: "C",
    status: "SCHEDULED",
    priority: 0,
    comment: null,
    createdAt: day("2025-01-01"),
    reference: { code: "C", label: "C" },
  };
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    referenceItem: { findMany: () => Promise.resolve([]) },
    trainingWish: { findMany: () => Promise.resolve([wish]) },
  } as unknown as DbOrTx;
  const back = async (facts: Partial<PersonFacts>) => {
    const { groups } = await personTrainings(
      db,
      {} as Actor,
      "p1",
      facts as PersonFacts,
      60,
      day("2026-12-29"),
    );
    return groups.flatMap((g) => g.lines).flatMap((l) => (l.comesBackAfterMiss ? [l.id] : []));
  };
  expect(await back({ status: "ACTIVE", archived: false })).toEqual([
    "recent",
    "old-with-request",
    "undated",
  ]);
  expect(await back({ status: "ACTIVE", archived: true })).toEqual([]);
  expect(await back({ status: "LEFT", archived: false })).toEqual([]);
});

it("a request for a training she has already is told apart, unless it is to renew or planned", async () => {
  const row = (id: string, code: string, patch: object) => ({
    id,
    ref: id,
    referenceId: code,
    result: "PASSED",
    date: day("2026-03-01"),
    expiresAt: null,
    place: null,
    cancelledAt: null,
    createdAt: day("2026-01-01"),
    sessionId: null,
    session: null,
    reference: { active: true, code, label: code, category: "SECOURS", sortOrder: 1 },
    ...patch,
  });
  const rows = [
    row("a", "HELD", {}),
    row("b", "SOON", { expiresAt: day("2027-01-31") }),
    row("c", "EXPIRED", { expiresAt: day("2026-12-01") }),
    row("d", "PLANNED", {}),
    row("e", "PLANNED", { result: "REGISTERED", date: day("2027-02-01") }),
    row("f", "CALLED_OFF", {}),
    // Left on a cancelled date by the old version: nothing is planned.
    row("g", "CALLED_OFF", {
      result: "REGISTERED",
      date: day("2027-02-01"),
      session: { startDate: day("2027-02-01"), endDate: null, cancelledAt: day("2026-12-20") },
    }),
  ];
  const wishes = ["HELD", "SOON", "EXPIRED", "PLANNED", "CALLED_OFF", "NEVER"].map((code) => ({
    id: code,
    referenceId: code,
    status: "OPEN",
    priority: 0,
    comment: null,
    createdAt: day("2026-01-01"),
    reference: { code, label: code },
  }));
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    referenceItem: { findMany: () => Promise.resolve([]) },
    trainingWish: { findMany: () => Promise.resolve(wishes) },
  } as unknown as DbOrTx;
  // Somebody suspended is in no list: her page is the only place left.
  for (const status of ["ACTIVE", "SUSPENDED"]) {
    const facts = { status, archived: false } as PersonFacts;
    const seen = await personTrainings(db, {} as Actor, "p1", facts, 60, day("2026-12-29"));
    const held = seen.wishes.filter((w) => w.alreadyHeld).map((w) => w.code);
    expect(held, status).toEqual(["HELD", "CALLED_OFF"]);
  }
});

it("the latest dated pass decides what is held, like the alerts", async () => {
  const pass = (id: string, code: string, date: string | null, expiresAt: string | null) => ({
    id,
    ref: id,
    referenceId: code,
    result: "PASSED",
    date: date && day(date),
    expiresAt: expiresAt && day(expiresAt),
    place: null,
    cancelledAt: null,
    createdAt: day("2026-01-01"),
    sessionId: null,
    session: null,
    reference: { active: true, code, label: code, category: "SECOURS", sortOrder: 1 },
  });
  const rows = [
    pass("a", "A", "2026-03-01", null),
    pass("b", "A", "2020-03-01", "2021-12-31"),
    pass("c", "B", null, "2027-12-31"),
    pass("d", "B", "2020-03-01", "2021-12-31"),
    pass("e", "C", "2025-03-01", "2027-01-31"),
    pass("f", "D", null, null),
  ];
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    referenceItem: { findMany: () => Promise.resolve([]) },
    trainingWish: { findMany: () => Promise.resolve([]) },
  } as unknown as DbOrTx;
  const facts = { status: "ACTIVE", archived: false } as PersonFacts;
  const { qualifications } = await personTrainings(
    db,
    {} as Actor,
    "p1",
    facts,
    60,
    day("2026-12-29"),
  );
  expect(qualifications.map((q) => `${q.code} ${q.deadline}`)).toEqual([
    "A ok",
    "B expired",
    "C soon",
    "D none",
  ]);
});
