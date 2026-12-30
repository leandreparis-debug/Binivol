import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { Tx } from "@/server/db";
import { engagementMinutes } from "@/lib/missions";
import { makeMission, makePerson, testNivol } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** Lot 13: the hours of the missions, added over rows written by the previous version. */
const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((name) => name.endsWith("_mission_hours"));
const sql = () => readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");

class Undo extends Error {}
/** Runs `work`, then undoes everything: the other tests find the schema as it was. */
async function undone(work: (tx: Tx) => Promise<void>) {
  let done = false;
  const run = db.$transaction(async (tx) => {
    await work(tx);
    done = true;
    throw new Undo();
  });
  await expect(run).rejects.toBeInstanceOf(Undo);
  expect(done).toBe(true);
}

const mission = (tx: Tx, id: string, start: string | null, minutes: number) =>
  tx.$executeRaw`INSERT INTO missions (id, type, name, date, start_time, duration_minutes, updated_at)
    VALUES (${id}, 'POSTE', 'Poste fictif', '2026-10-24', ${start}, ${minutes}, now())`;
const attendance = (tx: Tx, id: string, missionId: string, personId: string, minutes: number) =>
  tx.$executeRaw`INSERT INTO mission_attendances (id, mission_id, person_id, state, minutes, updated_at)
    VALUES (${id}, ${missionId}, ${personId}, 'PRESENT', ${minutes}, now())`;
const missionHours = (tx: Tx, id: string) =>
  tx.$queryRaw<{ start: string | null; end: string | null; minutes: number }[]>`
    SELECT start_time AS start, end_time AS "end", duration_minutes AS minutes
    FROM missions WHERE id = ${id}`.then((rows) => rows[0]);
const ownHours = (tx: Tx, id: string) =>
  tx.$queryRaw<{ start: string | null; end: string | null; minutes: number | null }[]>`
    SELECT start_time AS start, end_time AS "end", minutes
    FROM mission_attendances WHERE id = ${id}`.then((rows) => rows[0]);

beforeEach(async () => {
  await resetDatabase(db);
});

describe("migration mission_hours", () => {
  it("derives the end of a mission only when it is certain, never the hours of a person, and changes no length", async () => {
    const { id: personId } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await undone(async (tx) => {
      await tx.$executeRawUnsafe(`
        DROP TRIGGER missions_end_follows ON missions;
        DROP TRIGGER mission_attendances_hours_follow ON mission_attendances;
        DROP FUNCTION binivol_mission_end();
        DROP FUNCTION binivol_attendance_hours();
        ALTER TABLE missions DROP COLUMN end_time, DROP COLUMN organizer, DROP COLUMN organizer_other;
        ALTER TABLE mission_attendances DROP COLUMN start_time, DROP COLUMN end_time;
        DROP FUNCTION binivol_engagement_minutes(text, text);
        DROP FUNCTION binivol_end_time(text, integer);
        DROP TYPE "MissionOrganizer";`);
      await mission(tx, "day", "08:30", 390);
      await mission(tx, "night", "19:00", 720);
      await mission(tx, "unknown", null, 300);
      await mission(tx, "full", "08:00", 1440);
      await mission(tx, "days", "08:00", 2880);
      await attendance(tx, "a_day", "day", personId, 90);
      await attendance(tx, "a_night", "night", personId, 420);
      await attendance(tx, "a_unknown", "unknown", personId, 60);
      await attendance(tx, "a_days", "days", personId, 1500);

      await tx.$executeRawUnsafe(sql());

      expect(await missionHours(tx, "day")).toEqual({ start: "08:30", end: "15:00", minutes: 390 });
      expect(await missionHours(tx, "night")).toEqual({
        start: "19:00",
        end: "07:00",
        minutes: 720,
      });
      expect(await missionHours(tx, "unknown")).toEqual({ start: null, end: null, minutes: 300 });
      expect(await missionHours(tx, "full")).toEqual({ start: "08:00", end: null, minutes: 1440 });
      expect(await missionHours(tx, "days")).toEqual({ start: "08:00", end: null, minutes: 2880 });
      expect(await ownHours(tx, "a_day")).toEqual({ start: null, end: null, minutes: 90 });
      expect(await ownHours(tx, "a_night")).toEqual({ start: null, end: null, minutes: 420 });
      expect(await ownHours(tx, "a_unknown")).toEqual({ start: null, end: null, minutes: 60 });
      expect(await ownHours(tx, "a_days")).toEqual({ start: null, end: null, minutes: 1500 });
      expect(await tx.$queryRaw`SELECT DISTINCT organizer FROM missions`).toEqual([
        { organizer: null },
      ]);
    });
  });
});

describe("the previous version, while it is still online", () => {
  it("writes and changes a mission by its length: the end follows", async () => {
    await undone(async (tx) => {
      await mission(tx, "m", "08:00", 480);
      expect(await missionHours(tx, "m")).toEqual({ start: "08:00", end: "16:00", minutes: 480 });
      await tx.$executeRaw`UPDATE missions SET duration_minutes = 600 WHERE id = 'm'`;
      expect(await missionHours(tx, "m")).toMatchObject({ end: "18:00" });
      await tx.$executeRaw`UPDATE missions SET start_time = '20:00' WHERE id = 'm'`;
      expect(await missionHours(tx, "m")).toMatchObject({ end: "06:00" });
      await tx.$executeRaw`UPDATE missions SET name = 'Autre nom fictif' WHERE id = 'm'`;
      expect(await missionHours(tx, "m")).toMatchObject({ end: "06:00" });
      await tx.$executeRaw`UPDATE missions SET duration_minutes = 1500 WHERE id = 'm'`;
      expect(await missionHours(tx, "m")).toEqual({ start: "20:00", end: null, minutes: 1500 });
      await tx.$executeRaw`UPDATE missions SET start_time = NULL, duration_minutes = 60 WHERE id = 'm'`;
      expect(await missionHours(tx, "m")).toEqual({ start: null, end: null, minutes: 60 });
    });
  });

  it("changes the length of a person: when she came is not known, or no longer", async () => {
    const { id: personId } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await undone(async (tx) => {
      await mission(tx, "m", "08:00", 480);
      await attendance(tx, "a", "m", personId, 120);
      expect(await ownHours(tx, "a")).toEqual({ start: null, end: null, minutes: 120 });
      // Hers since the new version, then a length from the previous one.
      await tx.$executeRaw`UPDATE mission_attendances
        SET start_time = '09:00', end_time = '12:00', minutes = 180 WHERE id = 'a'`;
      await tx.$executeRaw`UPDATE mission_attendances SET minutes = 60 WHERE id = 'a'`;
      expect(await ownHours(tx, "a")).toEqual({ start: null, end: null, minutes: 60 });
      // Another field alone leaves her hours.
      await tx.$executeRaw`UPDATE mission_attendances
        SET start_time = '09:00', end_time = '12:00', minutes = 180 WHERE id = 'a'`;
      await tx.$executeRaw`UPDATE mission_attendances SET role = 'TRAINEE' WHERE id = 'a'`;
      expect(await ownHours(tx, "a")).toEqual({ start: "09:00", end: "12:00", minutes: 180 });
      await tx.$executeRaw`UPDATE mission_attendances
        SET minutes = NULL, state = 'ABSENT' WHERE id = 'a'`;
      expect(await ownHours(tx, "a")).toEqual({ start: null, end: null, minutes: null });
    });
  });
});

describe("one computation", () => {
  it("the database and the application agree on every quarter of an hour, and around midnight", async () => {
    const times = Array.from({ length: 96 }, (_, i) => {
      const [h, m] = [Math.floor(i / 4), (i % 4) * 15];
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }).concat("00:01", "23:59", "11:59");
    const rows = await db.$queryRaw<{ s: string; e: string; minutes: number; back: string }[]>`
      SELECT s, e, binivol_engagement_minutes(s, e) AS minutes,
        binivol_end_time(s, binivol_engagement_minutes(s, e)) AS back
      FROM unnest(${times}::text[]) s, unnest(${times}::text[]) e WHERE s <> e`;
    expect(rows).toHaveLength(99 * 98);
    expect(rows.filter((r) => engagementMinutes(r.s, r.e) !== r.minutes)).toEqual([]);
    expect(rows.filter((r) => r.back !== r.e)).toEqual([]);
  });

  it("refuses another length than the one of the hours", async () => {
    const hours = { startTime: "08:00", endTime: "12:00" };
    await expect(makeMission(db, { ...hours, durationMinutes: 480 })).rejects.toThrow(
      /missions_engagement/,
    );
    await expect(makeMission(db, { ...hours, durationMinutes: 240 })).resolves.toBeTruthy();
  });
});
