import { beforeEach, describe, expect, it } from "vitest";
import { seedBase } from "../../../../prisma/seed/index";
import { toParisDay } from "@/lib/dates";
import { loadActor } from "@/server/auth/loadActor";
import { createDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { comingPosts, openTraineeCount } from "@/server/services/parcours";
import { placeTrainee } from "@/server/services/placeTrainee";
import { startTrack, traineeBoard } from "@/server/services/trainees";
import { makeMission, makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

/* What the pages of the trainees read and write (`/parcours/stagiaires`). */

const db = getTestDb();
const today = toParisDay();
const plus = (days: number) => new Date(today.getTime() + days * 86_400_000);
let actor: Actor;

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  const user = await makeUser(db, { name: "Alix Fictive" });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("no actor");
  actor = loaded;
});

async function trainee(data: Parameters<typeof makePerson>[1] = {}) {
  const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...data });
  await startTrack(db, actor, { personId: person.id });
  return person;
}

describe("the list", () => {
  it("no query per person", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const count = async () => {
        queries.length = 0;
        const { total } = await traineeBoard(counted, actor, {}, today);
        return { total, queries: queries.length };
      };
      await trainee();
      const one = await count();
      for (let i = 0; i < 4; i += 1) await trainee();
      expect(await count()).toEqual({ total: 5, queries: one.queries });
    } finally {
      await counted.$disconnect();
    }
  });

  it("archived and departed hidden, suspended counted apart; the tab says the same total", async () => {
    const shown = await trainee();
    const paused = await trainee({ status: "PAUSED", pausedAt: today });
    const archived = await trainee();
    const left = await trainee();
    const suspended = await trainee();
    const inactive = await trainee();
    const set = (id: string, data: object) => db.person.update({ where: { id }, data });
    await set(archived.id, { archivedAt: new Date() });
    await set(left.id, { status: "LEFT", leftAt: today, leftReason: "MOVED" });
    await set(suspended.id, { status: "SUSPENDED" });
    await set(inactive.id, { status: "INACTIVE" });

    const board = await traineeBoard(db, actor, {}, today);
    expect(board.rows.map((r) => r.personId).sort()).toEqual([shown.id, paused.id].sort());
    expect(board).toMatchObject({ total: 2, withdrawn: 2 });
    expect(await openTraineeCount(db, actor, today)).toBe(board.total);
  });
});

describe("a post for a trainee", () => {
  it("offers the coming posts only, the nearest first", async () => {
    const make = (name: string, data: Parameters<typeof makeMission>[1]) =>
      makeMission(db, { name, ...data });
    await make("Loin", { date: plus(20) });
    await make("Demain", { date: plus(1) });
    const now = await make("Aujourd'hui", { date: today });
    await db.missionAttendance.create({
      data: { missionId: now.id, personId: (await trainee()).id, state: "REGISTERED" },
    });
    await make("Hier", { date: plus(-1) });
    await make("Réseau", { date: plus(2), type: "RESEAU" });
    await make("Annulé", {
      date: plus(3),
      cancelledAt: new Date(),
      cancelledById: actor.userId,
      cancelReason: "Pluie",
    });
    const posts = await comingPosts(db, actor, today);
    expect(posts.map((p) => p.name)).toEqual(["Aujourd'hui", "Demain", "Loin"]);
  });

  it("puts her on the post as a trainee, also when she was there as a volunteer", async () => {
    const { id: personId } = await trainee();
    const added = await makeMission(db, { date: plus(5) });
    const there = await makeMission(db, { date: plus(6) });
    await db.missionAttendance.create({
      data: { missionId: there.id, personId, state: "REGISTERED", role: "VOLUNTEER" },
    });
    for (const { id: missionId } of [added, there]) {
      await placeTrainee(db, actor, { personId, missionId }, today);
      await placeTrainee(db, actor, { personId, missionId }, today);
      expect(
        await db.missionAttendance.findMany({
          where: { missionId },
          select: { personId: true, role: true, state: true },
        }),
      ).toEqual([{ personId, role: "TRAINEE", state: "REGISTERED" }]);
    }
  });

  it("refuses a past mission, another type, and somebody without a track", async () => {
    const { id: personId } = await trainee();
    const past = await makeMission(db, { date: plus(-1) });
    const other = await makeMission(db, { date: plus(5), type: "RESEAU" });
    for (const { id: missionId } of [past, other])
      await expect(placeTrainee(db, actor, { personId, missionId }, today)).rejects.toThrow(
        "Choisis un poste à venir.",
      );
    const post = await makeMission(db, { date: plus(5) });
    const nobody = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await expect(
      placeTrainee(db, actor, { personId: nobody.id, missionId: post.id }, today),
    ).rejects.toThrow("Son parcours n'est plus ouvert. Recharge la page.");
    expect(await db.missionAttendance.count()).toBe(0);
  });
});
