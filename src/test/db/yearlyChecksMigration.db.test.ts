import { readFileSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { makePerson, testNivol } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The migration of lot 13, run again over rows written by the previous version (ADR-092, ADR-093). */
const db = getTestDb();
const sql = readFileSync(
  "prisma/migrations/20270104100000_yearly_checks_and_contacts_erasure/migration.sql",
  "utf8",
);

class Undo extends Error {}

/** One statement at a time; the body of a function holds semicolons. */
const statements = sql
  .replace(/^--.*$/gm, "")
  .split(/;\s*\n(?=\n|$)/)
  .map((s) => s.trim())
  .filter(Boolean);

beforeEach(async () => {
  await resetDatabase(db);
});

it("deletes no row, drops nothing, and turns no setting on", () => {
  const code = sql.replace(/--.*$/gm, "");
  expect(code).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP|settings|GRANT|erasure_due_at)\b/i);
  expect(code.match(/^UPDATE .*$/gm)).toEqual([
    'UPDATE "person_sensitive" SET "b3_status" = NULL WHERE "b3_status" IS NOT NULL;',
  ]);
});

it("keeps the day and who, forgets the outcome, and the previous version still writes", async () => {
  const people = await Promise.all(
    [1, 2, 3].map(() => makePerson(db, { status: "ACTIVE", nivol: testNivol() })),
  );
  const [checked, never, later] = people.map((p) => p.id);
  let done = false;
  const run = db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("DROP TABLE yearly_checks");
    await tx.$executeRawUnsafe('DROP TYPE "YearlyCheckKind"');
    await tx.$executeRawUnsafe("DROP TRIGGER person_sensitive_no_b3_outcome ON person_sensitive");
    await tx.$executeRawUnsafe("DROP FUNCTION person_sensitive_no_b3_outcome()");
    await tx.$executeRawUnsafe("ALTER TABLE person_sensitive DROP COLUMN contacts_erased_at");
    /** As the previous version writes: it knows neither the column nor the table. */
    const insert = (id: string, status: string, on: string) =>
      tx.$executeRawUnsafe(
        `INSERT INTO person_sensitive (id, person_id, street, b3_checked_at, b3_status, b3_checked_by_id, updated_at)
         VALUES ('row-${id}', '${id}', '1 rue Fictive', ${on}, '${status}', 'compte-fictif', '2026-01-01')`,
      );
    const page = async () =>
      tx.$queryRawUnsafe<Record<string, unknown>[]>("SELECT * FROM person_sensitive ORDER BY id");
    await insert(checked ?? "", "FLAGGED", "'2026-02-03'");
    await insert(never ?? "", "REQUESTED", "NULL");
    const before = await page();

    for (const statement of statements) await tx.$executeRawUnsafe(statement);

    const same = before.map((r) => ({ ...r, b3_status: null, contacts_erased_at: null }));
    expect(await page()).toEqual(same);
    const ticks = await tx.$queryRawUnsafe<Record<string, unknown>[]>(
      "SELECT person_id, kind::text, year, checked_on::text, checked_by_id, cancelled_at FROM yearly_checks",
    );
    expect(ticks).toEqual([
      {
        person_id: checked,
        kind: "B3",
        year: 2026,
        checked_on: "2026-02-03",
        checked_by_id: "compte-fictif",
        cancelled_at: null,
      },
    ]);

    // Still online while it runs, or put back later: its outcome is not kept.
    await insert(later ?? "", "FLAGGED", "'2026-05-06'");
    await tx.$executeRawUnsafe("UPDATE person_sensitive SET b3_status = 'CLEAR'");
    expect((await page()).map((r) => r.b3_status)).toEqual([null, null, null]);
    done = true;
    throw new Undo();
  });
  await expect(run).rejects.toBeInstanceOf(Undo);
  expect(done).toBe(true);
});

it("one standing tick per person, kind and year; the share reader reads nothing of it", async () => {
  const [index] = await db.$queryRaw<{ definition: string }[]>`
    SELECT indexdef AS definition FROM pg_indexes WHERE indexname = 'yearly_checks_one_standing'`;
  expect(index?.definition).toMatch(
    /^CREATE UNIQUE INDEX .*\(person_id, kind, year\) WHERE \(cancelled_at IS NULL\)$/,
  );
  const [rights] = await db.$queryRaw<{ any: boolean }[]>`
    SELECT has_table_privilege('binivol_share_reader', 'public.yearly_checks',
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS any`;
  expect(rights?.any).toBe(false);
});
