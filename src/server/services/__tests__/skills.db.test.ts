import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import type { Prisma } from "@/generated/prisma/client";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { loadActor } from "@/server/auth/loadActor";
import { createDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { listDirectory } from "@/server/services/directory";
import { matrixView } from "@/server/services/matrix";
import { skillsView } from "@/server/services/skills";
import { makePerson, makeReference, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let actor: Actor;

beforeAll(async () => {
  await seedDemo(db, { today: day });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("topaze");
  actor = loaded;
}, 180_000);

type Line = Omit<Prisma.TrainingRecordUncheckedCreateInput, "personId" | "referenceId">;

/** A present person with these lines for one training. */
async function withLines(
  referenceId: string,
  lastName: string,
  lines: Line[],
  data: Partial<Prisma.PersonUncheckedCreateInput> = {},
) {
  const person = await makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    firstName: "Test",
    lastName,
    ...data,
  });
  for (const line of lines) {
    await db.trainingRecord.create({ data: { personId: person.id, referenceId, ...line } });
  }
  return person;
}

const row = async (code: string) =>
  (await skillsView(db, actor, null, day)).skills.find((s) => s.code === code);

describe("skillsView: the skills", () => {
  it("the number who can do it equals the total of the directory with this skill", async () => {
    const { skills } = await skillsView(db, actor, null, day);
    const shown = new Map(skills.map((s) => [s.code, s.valid + s.expiring]));
    const references = await db.referenceItem.findMany({ where: { active: true } });
    let held = 0;
    for (const { code } of references) {
      const { total } = await listDirectory(db, actor, parseDirectoryQuery({ avec: code }), {
        day,
      });
      expect(shown.get(code) ?? 0, code).toBe(total);
      held += total;
    }
    expect(held).toBeGreaterThan(0);
    // Both kinds are there, trainings first, in the order of the reference list.
    const kinds = skills.map((s) => s.kind);
    expect(new Set(kinds)).toEqual(new Set(["TRAINING", "FUNCTION"]));
    expect(kinds.lastIndexOf("TRAINING")).toBeLessThan(kinds.indexOf("FUNCTION"));
  });

  it("the numbers of a row are those of its people", async () => {
    const { skills } = await skillsView(db, actor, null, day);
    for (const skill of skills) {
      const { people } = await skillsView(db, actor, skill.code, day);
      const count = (state: string) => people.filter((p) => p.state === state).length;
      expect(people.length, skill.code).toBeGreaterThan(0);
      expect(skill, skill.code).toMatchObject({
        valid: count("VALID"),
        expiring: count("EXPIRING"),
        expired: count("EXPIRED"),
        planned: count("PLANNED"),
      });
    }
  });

  it("no row for a skill nobody has, nor for an inactive one", async () => {
    const unused = await makeReference(db);
    const inactive = await makeReference(db, { active: false });
    await withLines(inactive.id, "Inactive", [{ result: "PASSED", date: day }]);
    expect(await row(unused.code)).toBeUndefined();
    expect(await row(inactive.code)).toBeUndefined();
    expect((await skillsView(db, actor, inactive.code, day)).people).toEqual([]);
    expect((await skillsView(db, actor, "NOPE", day)).people).toEqual([]);
  });

  it("PSE2 counts in PSE and PSE1, once per person", async () => {
    const before = await row("PSE");
    const one = await makeReference(db, { code: "PSE1" });
    const two = await makeReference(db, { code: "PSE2" });
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const person = await withLines(two.id, "Equipe", [{ result: "PASSED", date: day }]);
    // Her PSE is expired, but her PSE2 is valid.
    await db.trainingRecord.create({
      data: {
        personId: person.id,
        referenceId: pse.id,
        result: "PASSED",
        date: at("2020-01-01"),
        expiresAt: at("2021-01-01"),
      },
    });
    expect(await row("PSE")).toMatchObject({
      valid: (before?.valid ?? 0) + 1,
      expired: before?.expired,
    });
    expect((await row("PSE1"))?.valid).toBe(1);
    expect((await row("PSE2"))?.valid).toBe(1);
    await db.trainingRecord.deleteMany({ where: { referenceId: { in: [one.id, two.id] } } });
    await db.referenceItem.deleteMany({ where: { id: { in: [one.id, two.id] } } });
  });
});

describe("skillsView: the people of a skill", () => {
  it("each state with its date, the most urgent first", async () => {
    const { id, code } = await makeReference(db);
    const passed = (date: string | null, expiresAt: string | null): Line => ({
      result: "PASSED",
      date: date ? at(date) : null,
      expiresAt: expiresAt ? at(expiresAt) : null,
    });
    const registered = (date: string): Line => ({ result: "REGISTERED", date: at(date) });
    await withLines(id, "Valide", [passed("2026-01-01", "2027-06-30")]);
    await withLines(id, "SansFin", [passed(null, null)]);
    await withLines(id, "Bientot", [passed("2024-01-01", "2026-12-31")]);
    // A recycling is planned: the pass still counts.
    await withLines(id, "Recyclage", [
      passed("2024-01-01", "2026-11-30"),
      registered("2026-11-20"),
    ]);
    await withLines(id, "Dernier", [passed("2024-01-01", "2026-11-04")]);
    await withLines(id, "Expire", [passed("2022-01-01", "2026-11-03")]);
    await withLines(id, "Inscrit", [registered("2027-01-12"), registered("2026-12-05")]);
    // Expired, with a date taken: the date is what counts now.
    await withLines(id, "Reprise", [passed("2020-01-01", "2021-01-01"), registered("2026-12-06")]);
    await withLines(id, "Attente", [registered("2026-10-10")]);
    await withLines(id, "Confirmer", [{ result: "TO_CONFIRM", date: at("2026-10-11") }]);
    await withLines(id, "Echec", [{ result: "FAILED", date: at("2026-10-11") }]);

    const { people } = await skillsView(db, actor, code, day);
    expect(
      people.map((p) => [p.name, p.state, p.date?.toISOString().slice(0, 10) ?? null]),
    ).toEqual([
      ["Test Expire", "EXPIRED", "2026-11-03"],
      ["Test Bientot", "EXPIRING", "2026-12-31"],
      ["Test Dernier", "EXPIRING", "2026-11-04"],
      ["Test Recyclage", "EXPIRING", "2026-11-30"],
      ["Test Inscrit", "PLANNED", "2026-12-05"],
      ["Test Reprise", "PLANNED", "2026-12-06"],
      ["Test Attente", "PENDING", "2026-10-10"],
      ["Test Confirmer", "PENDING", "2026-10-11"],
      ["Test SansFin", "VALID", null],
      ["Test Valide", "VALID", "2027-06-30"],
    ]);
  });

  it("a function in progress, with its first day", async () => {
    const { id, code } = await makeReference(db, { kind: "FUNCTION" });
    const appoint = async (lastName: string, startDate: string, endDate: string | null) => {
      const person = await withLines(id, lastName, []);
      await db.appointment.create({
        data: {
          personId: person.id,
          referenceId: id,
          startDate: at(startDate),
          endDate: endDate ? at(endDate) : null,
        },
      });
    };
    await appoint("Enposte", "2025-09-01", null);
    await appoint("Ancien", "2020-09-01", "2024-09-01");
    await appoint("Futur", "2027-01-01", null);
    const { people } = await skillsView(db, actor, code, day);
    expect(people).toMatchObject([
      { name: "Test Enposte", state: "VALID", date: at("2025-09-01") },
    ]);
  });

  it("the people of the default directory only, with their phone and e-mail", async () => {
    const { id, code } = await makeReference(db);
    const line: Line[] = [{ result: "PASSED", date: day }];
    const kept = await withLines(id, "Active", line, {
      phone: "+33639980011",
      email: "active@exemple.test",
      usageName: "Usage",
    });
    await withLines(id, "Pause", line, { status: "PAUSED" });
    await withLines(id, "Suspendue", line, { status: "SUSPENDED" });
    await withLines(id, "Inactive", line, { status: "INACTIVE" });
    await withLines(id, "Archivee", line, { archivedAt: day });
    const { people } = await skillsView(db, actor, code, day);
    expect(people.map((p) => p.name)).toEqual(["Test Usage", "Test Pause"]);
    expect(people[0]).toEqual({
      ref: kept.ref,
      name: "Test Usage",
      phone: "+33639980011",
      email: "active@exemple.test",
      state: "VALID",
      date: null,
    });
  });
});

it("the number of queries does not depend on the skill nor on its people", async () => {
  const queries: string[] = [];
  const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
  try {
    const run = async (code: string | null) => {
      queries.length = 0;
      await skillsView(counted, actor, code, day);
      return queries.length;
    };
    const first = await run(null);
    expect(first).toBeGreaterThan(0);
    expect(await run("PSE")).toBe(first);
    expect(await run("CI")).toBe(first);
  } finally {
    await counted.$disconnect();
  }
});

it("the table says who is suspended", async () => {
  const person = await makePerson(db, { status: "SUSPENDED", nivol: testNivol() });
  const { rows } = await matrixView(db, actor, { category: null }, day);
  expect(rows.find((r) => r.id === person.id)?.status).toBe("SUSPENDED");
  expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["ACTIVE", "PAUSED", "SUSPENDED"]));
});
