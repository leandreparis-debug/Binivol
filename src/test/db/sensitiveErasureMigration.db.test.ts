import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { makePerson, testNivol } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The three dates of lot 11, added again over rows written by the previous version. */
const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((name) => name.endsWith("_sensitive_erasure"));
const COLUMNS = ["address_erased_at", "birth_erased_at", "erasure_due_at"];

class Undo extends Error {}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("migration sensitive_erasure", () => {
  it("only adds three empty columns and an index: no write, no CHECK, no right", () => {
    const sql = readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8")
      .replace(/--.*$/gm, "")
      .trim();
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE|DROP|INSERT|CHECK|GRANT|DEFAULT)\b/i);
    expect(sql.split(";").filter((s) => s.trim() !== "")).toHaveLength(2);
  });

  it("existing rows are equal after it, nobody is marked, and the previous version still writes", async () => {
    const { id: personId } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const { id: laterId } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const sql = readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");
    let checked = false;

    // Rolled back at the end: the other tests find the schema as it was.
    const run = db.$transaction(async (tx) => {
      /** Written as the previous version does: it does not know the columns. */
      const insert = (id: string, owner: string) =>
        tx.$executeRawUnsafe(
          `INSERT INTO person_sensitive (id, person_id, birth_date, street, city, updated_at)
           VALUES ('${id}', '${owner}', '1990-05-04', '1 rue Fictive', 'Versailles', now())`,
        );
      const rows = () =>
        tx.$queryRawUnsafe<Record<string, unknown>[]>(
          "SELECT * FROM person_sensitive ORDER BY created_at, id",
        );
      for (const column of COLUMNS)
        await tx.$executeRawUnsafe(`ALTER TABLE person_sensitive DROP COLUMN ${column}`);
      await insert("before", personId);
      const old = await rows();
      expect(Object.keys(old[0] ?? {})).not.toContain("erasure_due_at");

      await tx.$executeRawUnsafe(sql.split(";")[0] ?? "");
      await tx.$executeRawUnsafe(sql.split(";")[1] ?? "");

      const empty = { address_erased_at: null, birth_erased_at: null, erasure_due_at: null };
      expect(await rows()).toEqual(old.map((r) => ({ ...r, ...empty })));
      await insert("later", laterId);
      expect(await rows()).toHaveLength(2);
      expect((await rows()).every((r) => r.erasure_due_at === null)).toBe(true);
      checked = true;
      throw new Undo();
    });
    await expect(run).rejects.toBeInstanceOf(Undo);
    expect(checked).toBe(true);
  });

  it("indexes the marks only, and gives the share reader no right", async () => {
    const [index] = await db.$queryRaw<{ definition: string }[]>`
      SELECT indexdef AS definition FROM pg_indexes WHERE indexname = 'person_sensitive_erasure_due'`;
    expect(index?.definition).toMatch(/\(erasure_due_at\) WHERE \(erasure_due_at IS NOT NULL\)$/);
    const [rights] = await db.$queryRaw<{ any: boolean }[]>`
      SELECT has_any_column_privilege('binivol_share_reader', 'public.person_sensitive',
          'SELECT, INSERT, UPDATE, REFERENCES')
        OR has_any_column_privilege('binivol_share_reader', 'public.dossier_submissions',
          'SELECT, INSERT, UPDATE, REFERENCES')
        OR has_table_privilege('binivol_share_reader', 'public.person_sensitive',
          'DELETE, TRUNCATE, TRIGGER') AS any`;
    expect(rights?.any).toBe(false);
  });
});
