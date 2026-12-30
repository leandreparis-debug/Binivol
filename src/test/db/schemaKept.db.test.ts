import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { getTestDb } from "./testDatabase";

/** What the database holds: each column with its type, each enum with its values in order. */
interface Schema {
  tables: Record<string, Record<string, string>>;
  enums: Record<string, string[]>;
}

async function currentSchema(): Promise<Schema> {
  const db = getTestDb();
  const columns = await db.$queryRaw<{ table: string; column: string; type: string }[]>`
    SELECT c.relname::text AS "table", a.attname::text AS "column",
           format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS "type"
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND c.relname <> '_prisma_migrations' AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`;
  const values = await db.$queryRaw<{ name: string; value: string }[]>`
    SELECT t.typname::text AS name, e.enumlabel::text AS value
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typnamespace = 'public'::regnamespace
    ORDER BY t.typname, e.enumsortorder`;
  const schema: Schema = { tables: {}, enums: {} };
  for (const { table, column, type } of columns) (schema.tables[table] ??= {})[column] = type;
  for (const { name, value } of values) (schema.enums[name] ??= []).push(value);
  return schema;
}

/**
 * The tables, columns and enum values that were there before the unused code
 * was removed (lot 12): data goes with none of it. `schemaBefore.json` is a
 * record, never updated for a removal; a later migration may add.
 */
it("same tables, columns and enum values as before the lot", async () => {
  const before = JSON.parse(readFileSync("src/test/db/schemaBefore.json", "utf8")) as Schema;
  expect(Object.keys(before.tables)).toHaveLength(50);
  const now = await currentSchema();
  expect(now.tables).toMatchObject(before.tables);
  for (const [name, values] of Object.entries(before.enums)) {
    expect(now.enums[name] ?? [], name).toEqual(expect.arrayContaining(values));
  }
});
