import { beforeEach, describe, expect, it } from "vitest";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { makePerson } from "@/test/db/factories";
import { fillPurgeDates } from "../purgeDates";

const db = getTestDb();
const today = new Date("2026-12-29T00:00:00.000Z");
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const purgeDay = async (id: string) =>
  (await db.person.findUniqueOrThrow({ where: { id } })).purgeEligibleAt
    ?.toISOString()
    .slice(0, 10) ?? null;

async function people() {
  const old = await makePerson(db, { status: "LEFT", leftAt: d("2020-02-29"), legacyImport: true });
  const recent = await makePerson(db, {
    status: "LEFT",
    leftAt: d("2025-06-30"),
    legacyImport: true,
  });
  const dated = await makePerson(db, {
    status: "LEFT",
    leftAt: d("2024-01-01"),
    purgeEligibleAt: d("2027-01-01"),
  });
  const active = await makePerson(db, { status: "ACTIVE", legacyImport: true });
  return { old, recent, dated, active };
}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("fillPurgeDates", () => {
  it("only counts by default: nothing is written", async () => {
    const p = await people();
    expect(await fillPurgeDates(db, { today })).toEqual({
      missing: 2,
      alreadyDue: 1,
      written: 0,
    });
    expect(await purgeDay(p.old.id)).toBeNull();
    expect(await db.auditLog.count()).toBe(0);
  });

  it("writes the date of a normal departure, audited, and touches nobody else", async () => {
    const p = await people();
    expect(await fillPurgeDates(db, { today, write: true })).toMatchObject({ written: 2 });
    expect(await purgeDay(p.old.id)).toBe("2025-02-28");
    expect(await purgeDay(p.recent.id)).toBe("2030-06-30");
    expect(await purgeDay(p.dated.id)).toBe("2027-01-01");
    expect(await purgeDay(p.active.id)).toBeNull();
    const logs = await db.auditLog.findMany({ orderBy: { entityId: "asc" } });
    expect(logs.map((l) => l.entityId).sort()).toEqual([p.old.id, p.recent.id].sort());
    // UPDATE, not IMPORT: a later import must still see the changes made in the app.
    expect(logs.every((l) => l.action === "UPDATE" && l.actorLabel === "CLI")).toBe(true);
    expect(logs.every((l) => l.field === "purgeEligibleAt")).toBe(true);
    // Nobody is purged.
    expect(await db.person.count()).toBe(4);
  });

  it("locks people in id order, as the missions do: the two never block each other", async () => {
    const left = { status: "LEFT", leftAt: d("2025-06-30") } as const;
    await makePerson(db, { ...left, id: "z_last" });
    await makePerson(db, { ...left, id: "a_first" });
    let filling: Promise<unknown> | undefined;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM persons WHERE id = 'a_first' FOR SHARE`;
      filling = fillPurgeDates(db, { today, write: true });
      await expect
        .poll(async () => {
          const [row] = await db.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          return Number(row?.n);
        })
        .toBe(1);
      // It waits for the first one, holding nobody after her.
      await tx.$queryRaw`SELECT id FROM persons WHERE id = 'z_last' FOR SHARE NOWAIT`;
    });
    await expect(filling).resolves.toMatchObject({ written: 2 });
  });

  it("does nothing the second time", async () => {
    await people();
    await fillPurgeDates(db, { today, write: true });
    expect(await fillPurgeDates(db, { today, write: true })).toMatchObject({
      missing: 0,
      written: 0,
    });
    expect(await db.auditLog.count()).toBe(2);
  });

  it("uses the retention setting", async () => {
    const p = await people();
    await db.setting.create({ data: { key: "RETENTION_YEARS_AFTER_LEAVE", value: 1 } });
    await fillPurgeDates(db, { today, write: true });
    expect(await purgeDay(p.recent.id)).toBe("2026-06-30");
  });

  it("refuses to write in AUTOMATIC mode: the daily task would purge without anybody", async () => {
    const p = await people();
    await db.setting.create({ data: { key: "PURGE_MODE", value: "AUTOMATIC" } });
    await expect(fillPurgeDates(db, { today })).resolves.toMatchObject({ missing: 2 });
    await expect(fillPurgeDates(db, { today, write: true })).rejects.toThrow(/mode manuel/);
    expect(await purgeDay(p.old.id)).toBeNull();
  });
});
