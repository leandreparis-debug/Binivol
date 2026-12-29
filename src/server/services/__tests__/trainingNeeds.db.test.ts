import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { openTraineeIds } from "@/server/services/trainees";
import { makePerson, makeReference, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");

async function actorOf(userId: string): Promise<Actor> {
  const actor = await loadActor(db, userId);
  if (!actor) throw new Error("actor");
  return actor;
}

describe("loadTrainingNeeds", () => {
  let actor: Actor;
  let pse: { id: string };

  beforeEach(async () => {
    await resetDatabase(db);
    // An active account without function: equal rights.
    actor = await actorOf((await makeUser(db)).id);
    pse = await makeReference(db, { code: "PSE", label: "Premiers secours", sortOrder: 2 });
  });

  const wish = (personId: string, extra: object = {}) =>
    db.trainingWish.create({ data: { personId, referenceId: pse.id, ...extra } });

  it("an expired training and a request: one line, two reasons, directory fields only", async () => {
    const p = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      firstName: "Alix",
      lastName: "Exemple",
      email: "alix@exemple.test",
      phone: "0600000000",
    });
    await db.trainingRecord.create({
      data: {
        personId: p.id,
        referenceId: pse.id,
        result: "PASSED",
        date: d("2024-01-10"),
        expiresAt: d("2025-12-31"),
      },
    });
    const w = await wish(p.id, { priority: 1, comment: "Le samedi" });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([
      {
        referenceId: pse.id,
        code: "PSE",
        label: "Premiers secours",
        people: [
          {
            personId: p.id,
            referenceId: pse.id,
            wishId: w.id,
            ref: p.ref,
            name: "Alix Exemple",
            reasons: [
              { kind: "WISH", at: w.createdAt, priority: 1, comment: "Le samedi" },
              { kind: "EXPIRED", at: d("2025-12-31") },
            ],
          },
        ],
      },
    ]);
  });

  it("reads the date from the session and its cancellation", async () => {
    const at = new Date("2026-10-01T09:00:00.000Z");
    const cancelled = await db.trainingSession.create({
      data: { referenceId: pse.id, startDate: d("2026-11-20"), cancelledAt: at },
    });
    const live = await db.trainingSession.create({
      data: { referenceId: pse.id, startDate: d("2026-12-05") },
    });
    const [withDate, left, planned] = [
      await makePerson(db, { status: "ACTIVE", nivol: testNivol(), lastName: "Aaa" }),
      await makePerson(db, { status: "CANDIDATE", lastName: "Bbb" }),
      await makePerson(db, { status: "ACTIVE", nivol: testNivol(), lastName: "Ccc" }),
    ];
    const line = (personId: string, sessionId: string, cancelledAt: Date | null) =>
      db.trainingRecord.create({
        data: { personId, sessionId, cancelledAt, referenceId: pse.id, result: "REGISTERED" },
      });
    await line(withDate.id, cancelled.id, at);
    await line(left.id, cancelled.id, null);
    await line(planned.id, live.id, null);
    await wish(planned.id, { status: "SCHEDULED", sessionId: live.id });
    const [group, ...others] = await loadTrainingNeeds(db, actor, day);
    expect(others).toEqual([]);
    expect(group?.people.map((p) => [p.personId, p.reasons])).toEqual([
      [withDate.id, [{ kind: "DATE_CANCELLED", at: d("2026-11-20") }]],
      [left.id, [{ kind: "DATE_CANCELLED", at: d("2026-11-20") }]],
    ]);
  });

  it("leaves out archived people, those who left and withdrawn requests", async () => {
    const archived = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      archivedAt: new Date(),
    });
    const gone = await makePerson(db, {
      status: "LEFT",
      nivol: testNivol(),
      leftAt: d("2026-06-30"),
    });
    const present = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await wish(archived.id);
    await wish(gone.id);
    await wish(present.id, { status: "CANCELLED" });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([]);
  });

  it("groups follow the reference list, people of equal rank their name", async () => {
    // Same rank and label as another item: the code decides.
    const tcas = await makeReference(db, {
      code: "TCAS",
      label: "Module du tronc commun",
      sortOrder: 1,
    });
    const crb = await makeReference(db, { code: "CRB", label: "Autre module", sortOrder: 1 });
    const createdAt = new Date("2026-05-01T10:00:00.000Z");
    for (const lastName of ["Zeta", "Alpha", "Mu"]) {
      const p = await makePerson(db, {
        status: "ACTIVE",
        nivol: testNivol(),
        firstName: "Eden",
        lastName,
      });
      for (const item of [pse, tcas, crb]) {
        await db.trainingWish.create({ data: { personId: p.id, referenceId: item.id, createdAt } });
      }
    }
    const groups = await loadTrainingNeeds(db, actor, day);
    expect(groups.map((g) => [g.code, g.label])).toEqual([
      ["CRB", "Autre module"],
      ["TCAS", "Module du tronc commun"],
      ["PSE", "Premiers secours"],
    ]);
    for (const g of groups) {
      expect(g.people.map((p) => p.name)).toEqual(["Eden Alpha", "Eden Mu", "Eden Zeta"]);
    }
  });

  it("uses the alert delay of the unit", async () => {
    const p = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await db.trainingRecord.create({
      data: {
        personId: p.id,
        referenceId: pse.id,
        result: "PASSED",
        date: d("2024-01-10"),
        expiresAt: d("2026-12-31"),
      },
    });
    expect(await loadTrainingNeeds(db, actor, day)).toHaveLength(1);
    await db.setting.upsert({
      where: { key: "ALERT_DAYS_BEFORE_EXPIRY" },
      create: { key: "ALERT_DAYS_BEFORE_EXPIRY", value: 10 },
      update: { value: 10 },
    });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([]);
  });
});

describe("on the demo data", () => {
  const actors: Actor[] = [];

  beforeAll(async () => {
    await resetDatabase(db);
    await seedDemo(db, { today: day });
    for (const key of ["topaze", "action", "sans-fonction"]) {
      const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
      actors.push(await actorOf(user.id));
    }
  }, 180_000);

  const who = (i: number) => {
    const actor = actors[i];
    if (!actor) throw new Error(String(i));
    return actor;
  };

  it("everybody sees the same list, and looking at it writes nothing", async () => {
    const wishes = () => db.trainingWish.findMany({ orderBy: { id: "asc" } });
    const records = () => db.trainingRecord.findMany({ orderBy: { id: "asc" } });
    const before = [await wishes(), await records(), await db.auditLog.count()];
    const reference = await loadTrainingNeeds(db, who(0), day);
    expect(reference.length).toBeGreaterThan(0);
    for (const actor of actors) {
      expect(await loadTrainingNeeds(db, actor, day)).toEqual(reference);
    }
    expect([await wishes(), await records(), await db.auditLog.count()]).toEqual(before);
  });

  it("the module TCAS keeps its name", async () => {
    const item = await db.referenceItem.findUniqueOrThrow({ where: { code: "TCAS" } });
    expect(item.label).toBe("Module du tronc commun");
  });

  it("the GQS in the setting moves the alerts of the trainees only, and no figure", async () => {
    const trainees = await openTraineeIds(db, undefined, day);
    expect(trainees.size).toBe(6);
    const key = "CORE_TRAINING_CODES";
    const read = async () => {
      const alerts = await alertsFor(db, who(0), { day, scope: "all" });
      const isTrainee = (a: (typeof alerts)[number]) => trainees.has(a.personId ?? "");
      return {
        others: alerts.filter((a) => !isTrainee(a)),
        gqs: alerts.filter((a) => isTrainee(a) && a.message.includes("GQS")).length,
        core: alerts.filter((a) => a.code === "CORE_INCOMPLETE").length,
        figures: await dlusDashboard(db, who(1), { day }),
      };
    };
    expect((await db.setting.findUniqueOrThrow({ where: { key } })).value).toContain("GQS");
    const withGqs = await read();
    await db.setting.update({ where: { key }, data: { value: ["CRB", "TCAU", "TCAS"] } });
    // One has none, another is registered for it: both already lack another module.
    expect(await read()).toEqual({ ...withGqs, gqs: 0 });
    expect(withGqs.gqs).toBe(2);
    expect(withGqs.core).toBe(44);
  });
});
