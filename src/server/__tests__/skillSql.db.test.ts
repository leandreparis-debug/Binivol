import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo } from "../../../prisma/seed/index";
import type { TrainingResult } from "@/generated/prisma/enums";
import type { SkillFilter } from "@/lib/directoryFilters";
import {
  functionState,
  heldState,
  isValidState,
  trainingState,
  type RecordFact,
} from "@/server/qualification";
import { heldSql, heldUntilSql, skillsSql } from "@/server/skillSql";
import { makePerson, makeReference } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
const plus = (days: number) => new Date(day.getTime() + days * 86_400_000);
const NONE: SkillFilter = { codes: [], any: false };

interface Line {
  result?: TrainingResult;
  date?: Date | null;
  expiresAt?: Date | null;
  cancelledAt?: Date | null;
}

let skill: { id: string; code: string };
let job: { id: string; code: string };

/** A person with these lines for the skill X. */
async function withLines(...lines: Line[]): Promise<string> {
  const person = await makePerson(db);
  for (const line of lines) {
    await db.trainingRecord.create({
      data: { personId: person.id, referenceId: skill.id, result: "PASSED", ...line },
    });
  }
  return person.id;
}

async function withJob(data: { startDate?: Date; endDate?: Date; cancelledAt?: Date }) {
  const person = await makePerson(db);
  await db.appointment.create({ data: { personId: person.id, referenceId: job.id, ...data } });
  return person.id;
}

/** « avec » and « sans » for one person, « sans » being always the complement. */
async function holds(personId: string, code = skill.code): Promise<boolean> {
  const one = { codes: [code], any: false };
  const found = async (filter: { avec: SkillFilter; sans: SkillFilter }) => {
    const [condition] = skillsSql(filter, day);
    if (!condition) throw new Error("no condition");
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM persons p WHERE p.id = ${personId} AND ${condition}`;
    return rows.length === 1;
  };
  const avec = await found({ avec: one, sans: NONE });
  expect(await found({ avec: NONE, sans: one })).toBe(!avec);
  return avec;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  skill = await makeReference(db);
  job = await makeReference(db, { kind: "FUNCTION" });
}, 180_000);

describe("holding a skill on a day", () => {
  it("holds a pass not expired, or without expiry", async () => {
    expect(await holds(await withLines({ date: plus(-300), expiresAt: plus(200) }))).toBe(true);
    expect(await holds(await withLines({ date: plus(-300) }))).toBe(true);
  });

  it("holds until the last valid day included", async () => {
    expect(await holds(await withLines({ date: plus(-300), expiresAt: day }))).toBe(true);
    expect(await holds(await withLines({ date: plus(-300), expiresAt: plus(60) }))).toBe(true);
  });

  it("does not hold an expired pass", async () => {
    expect(await holds(await withLines({ date: plus(-300), expiresAt: plus(-1) }))).toBe(false);
  });

  it("the most recent dated pass counts", async () => {
    const old = { date: plus(-800), expiresAt: plus(-300) };
    expect(await holds(await withLines(old, { date: plus(-10), expiresAt: plus(300) }))).toBe(true);
    // Mirror of `trainingState`: an older pass does not make up for the latest one.
    const older = { date: plus(-800), expiresAt: null };
    expect(await holds(await withLines(older, { date: plus(-300), expiresAt: plus(-1) }))).toBe(
      false,
    );
  });

  it("two passes of the same day: the one valid the longest counts, in the pure state too", async () => {
    const lines = [
      { date: plus(-300), expiresAt: plus(-1) },
      { date: plus(-300), expiresAt: plus(300) },
    ];
    expect(await holds(await withLines(...lines))).toBe(true);
    for (const order of [lines, [...lines].reverse()]) {
      const facts = order.map((l) => ({ ...l, result: "PASSED" as const, cancelledAt: null }));
      expect(trainingState(facts, day, 60).status).toBe("VALID");
    }
  });

  it("holds an undated pass when nothing is dated", async () => {
    expect(await holds(await withLines({ date: null }))).toBe(true);
  });

  it("a dated pass wins over an undated one", async () => {
    const undated = { date: null };
    const expired = { date: plus(-300), expiresAt: plus(-1) };
    expect(await holds(await withLines(undated, expired))).toBe(false);
    expect(await holds(await withLines(undated, { ...expired, cancelledAt: day }))).toBe(true);
  });

  it("an undated pass with a known past expiry is expired", async () => {
    const expired = { date: null, expiresAt: plus(-1) };
    expect(await holds(await withLines(expired))).toBe(false);
    expect(await holds(await withLines({ date: null, expiresAt: day }))).toBe(true);
    expect(await holds(await withLines(expired, { date: null }))).toBe(true);
    expect(await holds(await withLines(expired, { date: plus(-10) }))).toBe(true);
  });

  it("a planned training is not held", async () => {
    expect(await holds(await withLines({ result: "REGISTERED", date: plus(20) }))).toBe(false);
  });

  it("a planned recycling keeps the valid pass", async () => {
    const pass = { date: plus(-300), expiresAt: plus(30) };
    expect(await holds(await withLines(pass, { result: "REGISTERED", date: plus(20) }))).toBe(true);
  });

  it("only a live pass counts", async () => {
    for (const result of ["TO_CONFIRM", "FAILED", "ABSENT"] as const) {
      expect(await holds(await withLines({ result, date: plus(-10) })), result).toBe(false);
    }
    expect(await holds(await withLines({ date: plus(-10), cancelledAt: day }))).toBe(false);
  });

  it("holds a function in progress", async () => {
    expect(await holds(await withJob({}), job.code)).toBe(true);
    expect(await holds(await withJob({ startDate: day, endDate: day }), job.code)).toBe(true);
  });

  it("does not hold a function ended or to come", async () => {
    expect(await holds(await withJob({ endDate: plus(-1) }), job.code)).toBe(false);
    expect(await holds(await withJob({ startDate: plus(1) }), job.code)).toBe(false);
    expect(await holds(await withJob({ cancelledAt: day }), job.code)).toBe(false);
  });

  it("an unknown code matches nobody", async () => {
    expect(await holds(await withLines({ date: day }), "NOPE")).toBe(false);
  });

  it("PSE2 counts as PSE1 and PSE, never the reverse", async () => {
    const one = await makeReference(db, { code: "PSE1" });
    const two = await makeReference(db, { code: "PSE2" });
    const base = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const held: Record<string, boolean[]> = {};
    for (const item of [base, one, two]) {
      const person = await makePerson(db);
      await db.trainingRecord.create({
        data: { personId: person.id, referenceId: item.id, result: "PASSED", date: day },
      });
      held[item.code] = [];
      for (const code of ["PSE", "PSE1", "PSE2", "PSC"]) {
        held[item.code]?.push(await holds(person.id, code));
      }
    }
    expect(held).toEqual({
      PSE: [true, false, false, false],
      PSE1: [true, true, false, false],
      PSE2: [true, true, true, false],
    });
    await db.trainingRecord.deleteMany({ where: { referenceId: { in: [one.id, two.id] } } });
    await db.referenceItem.deleteMany({ where: { id: { in: [one.id, two.id] } } });
  });

  /** A person with these lines, and what the SQL and the pure rule say of her FCPSE and FCFPSE. */
  async function yearly(lines: (Line & { of: string })[], on = day, obtainedBy?: Date) {
    const person = await makePerson(db);
    const facts = new Map<string, RecordFact[]>();
    for (const { of, ...line } of lines) {
      const { id } = await db.referenceItem.findUniqueOrThrow({ where: { code: of } });
      const fact = { result: "PASSED" as const, date: null, expiresAt: null, ...line };
      await db.trainingRecord.create({ data: { personId: person.id, referenceId: id, ...fact } });
      facts.set(of, [...(facts.get(of) ?? []), { cancelledAt: null, ...fact }]);
    }
    const out: boolean[] = [];
    for (const code of ["FCPSE", "FCFPSE"]) {
      const rows = await db.$queryRaw<unknown[]>`
        SELECT 1 FROM persons p WHERE p.id = ${person.id} AND ${heldSql(code, on, obtainedBy)}`;
      const sql = rows.length === 1;
      if (!obtainedBy) {
        expect(await holds(person.id, code), code).toBe(sql);
        const state = heldState(code, (c) => facts.get(c) ?? [], on, 60);
        expect(isValidState(state.status), code).toBe(sql);
        const [until] = await db.$queryRaw<{ day: Date | null }[]>`
          SELECT ${heldUntilSql([code], on)} AS day FROM persons p WHERE p.id = ${person.id}`;
        if (sql) expect(until?.day ?? null, code).toEqual(state.expiresAt);
      }
      out.push(sql);
    }
    return out;
  }
  const PSE = { of: "PSE" };
  const past = { date: plus(-800), expiresAt: plus(-300) };
  const now = { date: plus(-100), expiresAt: plus(300) };

  it.each<[string, (Line & { of: string })[], [boolean, boolean]]>([
    ["the FCFPSE is worth an FCPSE", [PSE, { of: "FCFPSE", ...now }], [true, true]],
    ["never the reverse", [PSE, { of: "FCPSE", ...now }], [true, false]],
    [
      "the best of the two",
      [PSE, { of: "FCPSE", ...past }, { of: "FCFPSE", ...now }],
      [true, true],
    ],
    [
      "an older FCFPSE valid longer than a recent FCPSE",
      [PSE, { of: "FCPSE", date: plus(-10), expiresAt: plus(-1) }, { of: "FCFPSE", ...now }],
      [true, true],
    ],
    ["both over", [PSE, { of: "FCPSE", ...past }, { of: "FCFPSE", ...past }], [false, false]],
    ["failed", [PSE, { of: "FCFPSE", ...now, result: "FAILED" }], [false, false]],
    ["cancelled", [PSE, { of: "FCFPSE", ...now, cancelledAt: day }], [false, false]],
    ["planned", [PSE, { of: "FCFPSE", result: "REGISTERED", date: plus(9) }], [false, false]],
    ["undated", [PSE, { of: "FCFPSE" }], [true, true]],
    [
      "undated, a dated FCPSE wins",
      [PSE, { of: "FCFPSE" }, { of: "FCPSE", ...past }],
      [false, true],
    ],
    [
      "no PSE",
      [
        { of: "FCPSE", ...now },
        { of: "FCFPSE", ...now },
      ],
      [false, false],
    ],
    [
      "PSE planned, failed or cancelled",
      [
        { ...PSE, result: "REGISTERED", date: plus(9) },
        { ...PSE, result: "FAILED", date: plus(-9) },
        { ...PSE, date: plus(-9), cancelledAt: day },
        { of: "FCPSE", ...now },
      ],
      [false, false],
    ],
    [
      "a PSE that is over",
      [
        { ...PSE, ...past },
        { of: "FCPSE", ...now },
      ],
      [true, false],
    ],
  ])("FCPSE and FCFPSE, SQL and pure state alike: %s", async (_, lines, expected) => {
    expect(await yearly(lines)).toEqual(expected);
  });

  it("the FCPSE in the past: with the PSE and the FCFPSE already obtained on that day", async () => {
    const lines = [
      { of: "PSE", date: plus(-200) },
      { of: "FCFPSE", ...now },
    ];
    expect(await yearly(lines, plus(-150), plus(-150))).toEqual([false, false]);
    expect(await yearly(lines, plus(-90), plus(-90))).toEqual([true, true]);
    const late = [
      { of: "PSE", date: plus(-50) },
      { of: "FCFPSE", ...now },
    ];
    expect(await yearly(late, plus(-90), plus(-90))).toEqual([false, false]);
  });

  it("heldSql equals isValidState for every person and code of the seed", async () => {
    const [people, references, records, appointments] = await Promise.all([
      db.person.findMany({ select: { id: true } }),
      db.referenceItem.findMany({ select: { id: true, code: true, kind: true } }),
      db.trainingRecord.findMany({ include: { session: true } }),
      db.appointment.findMany(),
    ]);
    const codeOf = new Map(references.map((r) => [r.id, r.code]));
    let positive = 0;
    for (const item of references) {
      const rows = await db.$queryRaw<{ id: string }[]>`
        SELECT p.id FROM persons p WHERE ${heldSql(item.code, day)}`;
      const expected = people.filter(({ id }) => {
        const mine = (r: { personId: string; referenceId: string }) =>
          r.personId === id && r.referenceId === item.id;
        const { status } =
          item.kind === "FUNCTION"
            ? functionState(appointments.filter(mine), day)
            : heldState(
                item.code,
                (code) =>
                  records
                    .filter((r) => r.personId === id && codeOf.get(r.referenceId) === code)
                    .map((r) => ({ ...r, sessionStart: r.session?.startDate ?? null })),
                day,
                60,
              );
        return isValidState(status);
      });
      positive += expected.length;
      expect(rows.map((r) => r.id).sort(), item.code).toEqual(expected.map((p) => p.id).sort());
    }
    expect(positive).toBeGreaterThan(50);
  });
});
