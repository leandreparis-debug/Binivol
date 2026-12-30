import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getTestDb } from "./testDatabase";

const migrationDirs = readdirSync("prisma/migrations", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe("migrations", () => {
  it("are all applied on an empty database, none failed", async () => {
    const rows = await getTestDb().$queryRaw<
      { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]
    >`
      SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY migration_name
    `;
    expect(rows.map((r) => r.migration_name)).toEqual(migrationDirs);
    expect(rows.every((r) => r.finished_at !== null && r.rolled_back_at === null)).toBe(true);
  });

  it("create the 51 tables (40 up to step 15, 5 for « À faire », account_tokens, 2 for the missions, person_comments, trainee_tracks, yearly_checks), the SQL helpers and the triggers", async () => {
    const db = getTestDb();
    const [tables] = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    `;
    expect(Number(tables?.n)).toBe(51);
    const functions = await db.$queryRaw<{ proname: string }[]>`
      SELECT proname FROM pg_proc WHERE proname LIKE 'binivol_%' ORDER BY proname
    `;
    expect(functions.map((f) => f.proname)).toEqual([
      "binivol_attendance_hours",
      "binivol_attendance_role",
      "binivol_check_appointment_reference",
      "binivol_end_time",
      "binivol_engagement_minutes",
      "binivol_forbid_log_mutation",
      "binivol_mission_end",
      "binivol_next_ref",
      "binivol_normalize",
    ]);
    const triggers = await db.$queryRaw<{ tgname: string }[]>`
      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname
    `;
    expect(triggers.map((t) => t.tgname)).toEqual([
      "access_logs_append_only",
      "appointments_reference_is_function",
      "audit_logs_append_only",
      "mission_attendances_hours_follow",
      "mission_attendances_role_follows",
      "missions_end_follows",
      "person_sensitive_no_b3_outcome",
    ]);
  });

  it("trainee_tracks: two CHECKs, one open track per person, no right for the share reader", async () => {
    const db = getTestDb();
    const checks = await db.$queryRaw<{ name: string; definition: string }[]>`
      SELECT conname::text AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid = 'trainee_tracks'::regclass AND contype = 'c' ORDER BY conname
    `;
    expect(checks).toEqual([
      { name: "trainee_tracks_ended_after_start", definition: "CHECK ((ended_on >= started_on))" },
      {
        name: "trainee_tracks_ended_complete",
        definition: "CHECK (((ended_on IS NULL) = (end_reason IS NULL)))",
      },
    ]);
    const [index] = await db.$queryRaw<{ definition: string }[]>`
      SELECT indexdef AS definition FROM pg_indexes WHERE indexname = 'trainee_tracks_one_open'
    `;
    expect(index?.definition).toMatch(
      /^CREATE UNIQUE INDEX .*\(person_id\) WHERE \(ended_on IS NULL\)$/,
    );
    const [rights] = await db.$queryRaw<{ any: boolean }[]>`
      SELECT has_table_privilege('binivol_share_reader', 'public.trainee_tracks',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS any
    `;
    expect(rights?.any).toBe(false);
  });

  it("normalise text without the unaccent extension", async () => {
    const [row] = await getTestDb().$queryRaw<
      { v: string }[]
    >`SELECT binivol_normalize('Élodie Lætitia CŒUR') AS v`;
    expect(row?.v).toBe("elodie laetitia coeur");
  });
});
