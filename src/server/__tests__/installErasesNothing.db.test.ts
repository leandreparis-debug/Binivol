import { beforeEach, describe, expect, it } from "vitest";
import { seedBase, seedDemo } from "../../../prisma/seed/index";
import { makePerson, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { automationSettings } from "../automationSettings";
import { runDailyTask } from "../services/automation";
import { checkStartupEnv } from "../startup";
import { memoryStorage } from "../storage/memory";

/**
 * Installing erases nothing: seeding, starting and the daily task leave
 * the page and the dossiers of everybody byte for byte the same. The migration
 * itself is checked in `src/test/db/sensitiveErasureMigration.db.test.ts`.
 */
const db = getTestDb();
const now = new Date("2026-11-06T06:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

async function bothTables() {
  const rows = await db.$queryRaw<{ row: string }[]>`
    SELECT t::text AS row FROM person_sensitive t
    UNION ALL SELECT t::text FROM dossier_submissions t ORDER BY 1`;
  return rows.map((r) => r.row);
}

const erasureSetting = async () =>
  (await db.setting.findUnique({ where: { key: "SENSITIVE_ERASURE" } }))?.value;

beforeEach(async () => {
  await resetDatabase(db);
});

describe("installing erases nothing", () => {
  it("base seed, start and daily tasks: every row of both tables stays byte for byte the same", async () => {
    await seedDemo(db, { today: day("2026-11-06") });
    // As before this lot: no setting yet, and people integrated long ago.
    await db.setting.delete({ where: { key: "SENSITIVE_ERASURE" } });
    // An adult, a minor, and one who turns 18 on the second day.
    for (const birthDate of [day("1990-05-04"), day("2012-05-04"), day("2008-11-07")]) {
      const { id: personId } = await makePerson(db, {
        status: "ACTIVE",
        nivol: testNivol(),
        entryDate: day("2025-11-06"),
      });
      await db.personSensitive.create({
        data: {
          personId,
          birthDate,
          birthCity: "Naissanceville",
          street: "1 rue Fictive",
          city: "Versailles",
          // Even with a mark left by somebody.
          erasureDueAt: day("2026-11-01"),
        },
      });
      await db.dossierSubmission.create({
        data: {
          personId,
          status: "VOID",
          schemaVersion: 4,
          data: {
            identity: { birthDate: birthDate.toISOString().slice(0, 10) },
            contact: { street: "1 rue Fictive" },
          },
        },
      });
    }
    const before = await bothTables();
    expect(before.length).toBeGreaterThan(60);

    await seedBase(db);
    expect(await erasureSetting()).toBe("OFF");
    await seedBase(db);
    expect(checkStartupEnv(process.env).fatal).toBeNull();
    expect((await runDailyTask(db, now, () => memoryStorage())).status).toBe("done");
    const tomorrow = new Date(now.getTime() + 86_400_000);
    expect((await runDailyTask(db, tomorrow, () => memoryStorage())).status).toBe("done");

    expect(await bothTables()).toEqual(before);
    expect(await db.auditLog.count({ where: { entity: "SensitiveErasure" } })).toBe(0);
  });

  it("the demo seed marks nobody and dates nothing", async () => {
    await seedDemo(db, { today: day("2026-11-06") });
    expect(
      await db.personSensitive.count({
        where: {
          OR: [
            { erasureDueAt: { not: null } },
            { addressErasedAt: { not: null } },
            { birthErasedAt: { not: null } },
          ],
        },
      }),
    ).toBe(0);
    expect(await erasureSetting()).toBe("OFF");
  });

  it("the base seed never changes a value already there, whoever wrote the row", async () => {
    // Written by the settings screen: its id is not the one of the seed.
    await db.setting.create({ data: { key: "SENSITIVE_ERASURE", value: "ON" } });
    await seedBase(db);
    await seedBase(db);
    expect(await erasureSetting()).toBe("ON");
    expect(await db.setting.count({ where: { key: "SENSITIVE_ERASURE" } })).toBe(1);
  });

  it("read by the settings screen: absent or invalid means OFF", async () => {
    expect((await automationSettings(db)).sensitiveErasure).toBe("OFF");
    await db.setting.create({ data: { key: "SENSITIVE_ERASURE", value: true } });
    expect((await automationSettings(db)).sensitiveErasure).toBe("OFF");
    await db.setting.update({ where: { key: "SENSITIVE_ERASURE" }, data: { value: "ON" } });
    expect((await automationSettings(db)).sensitiveErasure).toBe("ON");
  });
});
