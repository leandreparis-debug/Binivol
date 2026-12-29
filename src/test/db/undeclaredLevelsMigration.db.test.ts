import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { makePerson } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The columns of lot 10, added again over rows written by the previous version. */
const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((name) => name.endsWith("_undeclared_levels"));
const TABLES = ["person_skills", "person_languages"] as const;

class Undo extends Error {}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("migration undeclared_levels", () => {
  it("existing rows keep their level after the migration, and the previous version still writes", async () => {
    const { id: personId } = await makePerson(db);
    const sql = readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");
    const levels = { person_skills: "EXPERT", person_languages: "FLUENT" };
    let checked = 0;

    // Rolled back at the end: the other tests find the schema as it was.
    const run = db.$transaction(async (tx) => {
      /** Written as the previous version does: it does not know the column. */
      const insert = (table: (typeof TABLES)[number], id: string) =>
        tx.$executeRawUnsafe(
          `INSERT INTO ${table} (id, person_id, label, level, updated_at)
           VALUES ('${id}', '${personId}', 'Fictif', '${levels[table]}', now())`,
        );
      for (const table of TABLES) {
        await tx.$executeRawUnsafe(`ALTER TABLE ${table} DROP COLUMN level_declared`);
        await insert(table, "before");
      }
      const old = await Promise.all(TABLES.map((t) => tx.$queryRawUnsafe(`SELECT * FROM ${t}`)));

      await tx.$executeRawUnsafe(sql);

      for (const [i, table] of TABLES.entries()) {
        const migrated = await tx.$queryRawUnsafe<object[]>(`SELECT * FROM ${table}`);
        expect(migrated).toEqual((old[i] as object[]).map((r) => ({ ...r, level_declared: true })));
        await insert(table, "after");
        expect(
          await tx.$queryRawUnsafe(
            `SELECT level::text, level_declared FROM ${table} WHERE id = 'after'`,
          ),
        ).toEqual([{ level: levels[table], level_declared: true }]);
        checked += 1;
      }
      throw new Undo();
    });
    await expect(run).rejects.toBeInstanceOf(Undo);
    expect(checked).toBe(2);
  });
});
