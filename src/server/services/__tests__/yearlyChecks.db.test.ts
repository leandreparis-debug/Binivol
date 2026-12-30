import { beforeEach, describe, expect, it } from "vitest";
import { alertsFor } from "@/server/alerts/load";
import type { Actor } from "@/server/policy/types";
import { loadPersonFacts } from "@/server/policy/facts";
import { purgePeople } from "@/server/services/purge";
import { setMinorSupervisor } from "@/server/services/personWrites";
import { setYearlyCheck, yearlyChecks } from "@/server/services/yearlyChecks";
import { memoryStorage } from "@/server/storage/memory";
import { timelineOf } from "@/server/timeline";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

/**
 * « B3 vu » and « Autorisation de conduite »: one tick per civil year (ADR-092). The B3 is asked only
 * of somebody whose box « Encadre des mineurs » is ticked.
 */
const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const nextYear = new Date("2027-01-01T00:00:00.000Z");
let actor: Actor;

async function account(name: string): Promise<Actor> {
  const user = await makeUser(db, { name });
  return {
    userId: user.id,
    name,
    email: user.email,
    // Without any function: every active account may tick (docs/permissions.md).
    profiles: new Set(),
  };
}

/** Supervises minors unless said otherwise. */
const volunteer = async (over: Parameters<typeof makePerson>[1] = {}) =>
  (
    await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      regularMinorSupervisor: true,
      ...over,
    })
  ).id;
const supervise = (personId: string, supervises: boolean) =>
  setMinorSupervisor(db, actor, { personId, supervises });

async function shown(personId: string, on = day) {
  const facts = await loadPersonFacts(db, personId, on);
  if (!facts) throw new Error("person");
  return yearlyChecks(db, actor, personId, facts, on);
}
const tick = (personId: string, kind: "B3" | "DRIVING", on = day, by = actor) =>
  setYearlyCheck(db, by, { personId, kind, year: on.getUTCFullYear(), checked: true }, on);
const untick = (personId: string, kind: "B3" | "DRIVING", on = day, by = actor) =>
  setYearlyCheck(db, by, { personId, kind, year: on.getUTCFullYear(), checked: false }, on);
const lastB3 = async (personId: string) =>
  (await db.personSensitive.findUnique({ where: { personId } }))?.b3CheckedAt ?? null;
const rows = (personId: string) =>
  db.yearlyCheck.findMany({
    where: { personId },
    orderBy: [{ year: "asc" }, { createdAt: "asc" }],
  });
const b3Due = async (on = day) =>
  (await alertsFor(db, actor, { day: on, scope: "all" })).flatMap((a) =>
    a.code === "B3_DUE" && a.personId ? [a.personId] : [],
  );

beforeEach(async () => {
  await resetDatabase(db);
  actor = await account("Camille Essai");
});

describe("ticking", () => {
  it.each(["B3", "DRIVING"] as const)("%s: the day and who", async (kind) => {
    const id = await volunteer();
    expect(await shown(id)).toEqual({ year: 2026, minors: true, B3: null, DRIVING: null });
    await tick(id, kind);
    const other = kind === "B3" ? "DRIVING" : "B3";
    expect(await shown(id)).toEqual({
      year: 2026,
      minors: true,
      [kind]: { on: day, by: "Camille Essai" },
      [other]: null,
    });
  });

  it("twice: refused, the first one stays", async () => {
    const id = await volunteer();
    await tick(id, "DRIVING");
    await expect(tick(id, "DRIVING", day, await account("Noé Essai"))).rejects.toThrow(
      /déjà coché/,
    );
    expect((await shown(id)).DRIVING?.by).toBe("Camille Essai");
  });

  it("two responsibles at the same moment: only one tick", async () => {
    const id = await volunteer();
    const noe = await account("Noé Essai");
    const done = await Promise.allSettled([tick(id, "B3"), tick(id, "B3", day, noe)]);
    expect(done.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await rows(id)).toHaveLength(1);
  });

  it("a page left open since last year: refused, nothing is written", async () => {
    const id = await volunteer();
    await expect(
      setYearlyCheck(db, actor, { personId: id, kind: "B3", year: 2026, checked: true }, nextYear),
    ).rejects.toThrow("L'année a changé. Recharge la page.");
    expect(await rows(id)).toEqual([]);
  });

  it("on 1 January both are to tick again, and the past year stays", async () => {
    const id = await volunteer();
    await tick(id, "B3");
    await tick(id, "DRIVING");
    expect(await shown(id, nextYear)).toEqual({
      year: 2027,
      minors: true,
      B3: null,
      DRIVING: null,
    });
    await tick(id, "B3", nextYear);
    await tick(id, "DRIVING", nextYear);
    expect((await rows(id)).map((r) => [r.kind, r.year, r.cancelledAt]).sort()).toEqual([
      ["B3", 2026, null],
      ["B3", 2027, null],
      ["DRIVING", 2026, null],
      ["DRIVING", 2027, null],
    ]);
  });
});

describe("unticking", () => {
  it("takes the tick back, keeps its trace, and it can be ticked again", async () => {
    const id = await volunteer();
    await tick(id, "DRIVING");
    await untick(id, "DRIVING");
    expect((await shown(id)).DRIVING).toBeNull();
    expect(await rows(id)).toMatchObject([
      { kind: "DRIVING", year: 2026, cancelledById: actor.userId },
    ]);
    const audits = await db.auditLog.findMany({ where: { entity: "YearlyCheck" } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["CREATE", "CANCEL"]));
    await tick(id, "DRIVING");
    expect((await shown(id)).DRIVING).not.toBeNull();
  });

  it("what is not ticked: refused", async () => {
    await expect(untick(await volunteer(), "B3")).rejects.toThrow(/n'est pas coché/);
  });

  it("B3: the last check goes back to the one of the past year", async () => {
    const id = await volunteer();
    await db.personSensitive.create({
      data: { personId: id, b3CheckedAt: new Date("2025-03-04T00:00:00.000Z") },
    });
    await tick(id, "B3");
    expect(await lastB3(id)).toEqual(day);
    await untick(id, "B3");
    expect(await lastB3(id)).toEqual(new Date("2025-03-04T00:00:00.000Z"));
    expect((await shown(id)).B3).toBeNull();
  });

  it("B3 known by its date alone (workbook, previous version): shown, and can be unticked", async () => {
    const id = await volunteer();
    const on = new Date("2026-02-03T00:00:00.000Z");
    await db.personSensitive.create({ data: { personId: id, b3CheckedAt: on } });
    expect((await shown(id)).B3).toEqual({ on, by: null });
    await expect(tick(id, "B3")).rejects.toThrow(/déjà coché/);
    await untick(id, "B3");
    expect(await lastB3(id)).toBeNull();
    expect(await rows(id)).toMatchObject([{ checkedOn: on, cancelledById: actor.userId }]);
  });
});

describe("« Encadre des mineurs »", () => {
  it.each([null, false])("%s: no B3 on the page, and the server refuses it", async (minors) => {
    const id = await volunteer({ regularMinorSupervisor: minors });
    expect(await shown(id)).toMatchObject({ minors: false, B3: null });
    await expect(tick(id, "B3")).rejects.toThrow(/n'encadre pas de mineurs/);
    expect(await rows(id)).toEqual([]);
    expect(await lastB3(id)).toBeNull();
    // The authorisation to drive is for everybody.
    await tick(id, "DRIVING");
    expect((await shown(id)).DRIVING).not.toBeNull();
  });

  it("a screen left open after it was unticked: neither ticked nor unticked", async () => {
    const id = await volunteer();
    await tick(id, "B3");
    await supervise(id, false);
    await expect(tick(id, "B3")).rejects.toThrow(/n'encadre pas de mineurs/);
    await expect(untick(id, "B3")).rejects.toThrow(/n'encadre pas de mineurs/);
    expect(await rows(id)).toMatchObject([{ cancelledAt: null }]);
  });

  it("ticked, the B3 is asked; unticked, it is not; ticked again, what was seen comes back", async () => {
    const id = await volunteer({ regularMinorSupervisor: null });
    expect(await b3Due()).toEqual([]);
    await supervise(id, true);
    expect(await b3Due()).toEqual([id]);
    await supervise(id, false);
    expect(await b3Due()).toEqual([]);

    await supervise(id, true);
    await tick(id, "B3");
    await supervise(id, false);
    expect((await shown(id)).B3).toBeNull();
    expect(await rows(id)).toMatchObject([{ kind: "B3", year: 2026, cancelledAt: null }]);
    await supervise(id, true);
    expect((await shown(id)).B3).toEqual({ on: day, by: "Camille Essai" });
    expect(await b3Due()).toEqual([]);
  });

  it("each change is traced; the same value twice writes nothing", async () => {
    const id = await volunteer({ regularMinorSupervisor: null });
    await supervise(id, true);
    await supervise(id, true);
    const audits = await db.auditLog.findMany({
      where: { entityId: id, field: "regularMinorSupervisor" },
    });
    expect(audits).toMatchObject([{ actorId: actor.userId, newValue: true }]);
  });

  it("unticked at the very moment the B3 is ticked: never a B3 added after", async () => {
    const id = await volunteer();
    await Promise.allSettled([supervise(id, false), tick(id, "B3")]);
    expect((await shown(id)).minors).toBe(false);
    await expect(tick(id, "B3")).rejects.toThrow(/n'encadre pas de mineurs/);
  });
});

describe("around", () => {
  it("the alert is for the regular supervisors of minors only, and follows the box", async () => {
    const supervisor = await volunteer();
    await volunteer({ regularMinorSupervisor: false });
    await volunteer({ regularMinorSupervisor: null });
    expect(await b3Due()).toEqual([supervisor]);
    await tick(supervisor, "DRIVING");
    expect(await b3Due()).toEqual([supervisor]);
    await tick(supervisor, "B3");
    expect(await b3Due()).toEqual([]);
    await untick(supervisor, "B3");
    expect(await b3Due()).toEqual([supervisor]);
    await tick(supervisor, "B3");
    expect(await b3Due(nextYear)).toEqual([supervisor]);
  });

  it("the history says what stands, never what was unticked", async () => {
    const id = await volunteer();
    await tick(id, "B3");
    await tick(id, "DRIVING");
    const facts = await loadPersonFacts(db, id, day);
    if (!facts) throw new Error("person");
    const titles = async () => (await timelineOf(db, actor, id, facts)).map((e) => e.title);
    expect(await titles()).toEqual(
      expect.arrayContaining(["B3 vu", "Autorisation de conduite 2026"]),
    );
    await untick(id, "B3");
    expect(await titles()).not.toContain("B3 vu");
  });

  it("the purge leaves no trace of the ticks, unticked ones included", async () => {
    const id = await volunteer({
      status: "LEFT",
      leftAt: new Date("2015-01-01"),
      purgeEligibleAt: new Date("2020-01-01"),
    });
    await tick(id, "B3");
    await untick(id, "B3");
    const [row] = await rows(id);
    expect(await db.auditLog.count({ where: { entityId: row?.id ?? "" } })).toBe(2);
    await purgePeople(db, memoryStorage(), actor, { personIds: [id] });
    expect(await db.yearlyCheck.count()).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: row?.id ?? "" } })).toBe(0);
  });
});
