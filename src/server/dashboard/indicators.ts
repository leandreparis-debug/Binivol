import { Prisma } from "@/generated/prisma/client";
import { parseIndicators, type DashboardIndicator } from "@/lib/indicators";
import type { DbOrTx } from "../db";
import { parisMidnight } from "../import/values";

/**
 * SQL of the DLUS indicators (step 16, docs/tableaux-de-bord.md), on
 * `persons p`. The same condition filters the directory
 * (`/benevoles?indicateur=KEY`) and counts the dashboard figure, after the
 * directory's own conditions (visibility first): same filter, same total.
 *
 * - « Présent actif » = status ACTIVE (paused and suspended people are not
 *   counted in the operational strength);
 * - a valid training = the pass that counts (`countingPassSql`) has not
 *   expired on the day;
 * - an enrolment = REGISTERED, not cancelled, in a session not cancelled and
 *   not finished yet (end date, or start date, on or after the day), or
 *   without session and dated on or after the day (or undated).
 */

/** The setting `DASHBOARD_INDICATORS` (the defaults when absent). */
export async function loadIndicators(db: DbOrTx): Promise<readonly DashboardIndicator[]> {
  const row = await db.setting.findUnique({ where: { key: "DASHBOARD_INDICATORS" } });
  return parseIndicators(row?.value);
}

/**
 * The one pass that counts for each training of `codes`, as rows
 * `(expires_at)`: the most recent dated one, and an undated one only when nothing
 * is dated (the rule of `trainingState`, `../qualification.ts`). `obtainedBy`:
 * only what was already obtained on that day.
 *
 * The only place of Chiffres where this rule is written: lot 7 replaces it
 * by its `heldSql`.
 */
function countingPassSql(codes: readonly string[], obtainedBy?: Date): Prisma.Sql {
  const obtained = obtainedBy
    ? Prisma.sql`AND (tr.date IS NULL OR tr.date <= ${obtainedBy}::date)`
    : Prisma.empty;
  return Prisma.sql`(
    SELECT DISTINCT ON (tr.reference_id) tr.expires_at
    FROM training_records tr
    JOIN reference_items ri ON ri.id = tr.reference_id
    WHERE tr.person_id = p.id AND ri.code = ANY(${[...codes]}::text[])
      AND tr.result = 'PASSED'::"TrainingResult" AND tr.cancelled_at IS NULL ${obtained}
    ORDER BY tr.reference_id, tr.date DESC NULLS LAST, tr.expires_at DESC NULLS FIRST
  )`;
}

/** Holds a valid training of `codes` on `day`. A known expiry applies to an undated pass too. */
function validSql(codes: readonly string[], day: Date, obtainedBy?: Date): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM ${countingPassSql(codes, obtainedBy)} pass
    WHERE pass.expires_at IS NULL OR pass.expires_at >= ${day}::date
  )`;
}

/** Scalar: the last expiry among the trainings that make her count, or NULL. */
export function indicatorExpirySql(def: DashboardIndicator): Prisma.Sql {
  return Prisma.sql`(SELECT max(pass.expires_at) FROM ${countingPassSql(def.required)} pass)`;
}

function enrolledSql(codes: readonly string[], day: Date): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM training_records tr
    JOIN reference_items ri ON ri.id = tr.reference_id
    LEFT JOIN training_sessions ts ON ts.id = tr.session_id
    WHERE tr.person_id = p.id AND ri.code = ANY(${[...codes]}::text[])
      AND tr.result = 'REGISTERED'::"TrainingResult" AND tr.cancelled_at IS NULL
      AND (
        (ts.id IS NOT NULL AND ts.cancelled_at IS NULL
          AND coalesce(ts.end_date, ts.start_date) >= ${day}::date)
        OR (ts.id IS NULL AND (tr.date IS NULL OR tr.date >= ${day}::date))
      )
  )`;
}

/** The people counted by the indicator today. */
export function indicatorSql(def: DashboardIndicator, day: Date): Prisma.Sql {
  const holds = def.kind === "valid" ? validSql(def.required, day) : enrolledSql(def.required, day);
  const excluded =
    def.excluded.length > 0 ? Prisma.sql`AND NOT ${validSql(def.excluded, day)}` : Prisma.empty;
  return Prisma.sql`(p.status = 'ACTIVE'::"PersonStatus" AND ${holds} ${excluded})`;
}

const nextDay = (day: Date) => new Date(day.getTime() + 86_400_000);

/**
 * In the unit at the end of `day`: entered, not left, not archived yet.
 * Somebody without an entry date is never in it. Past pauses are not known, so
 * people paused, suspended or inactive **today** are left out of every day:
 * the past and today count the same population. People archived since count
 * until that day, whatever their last status.
 */
export function presentSql(day: Date): Prisma.Sql {
  return Prisma.sql`(p.status <> 'CANDIDATE'::"PersonStatus"
    AND (p.archived_at IS NOT NULL OR p.status::text IN ('ACTIVE', 'LEFT'))
    AND p.entry_date <= ${day}::date
    AND (p.left_at IS NULL OR p.left_at > ${day}::date)
    AND (p.archived_at IS NULL OR p.archived_at >= ${parisMidnight(nextDay(day))}))`;
}

/**
 * The people of a `valid` indicator on a past day, archived since or not.
 * An estimate: see `presentSql` for the pauses. Nothing for an `enrolled` one: a past registration has been
 * replaced by its result.
 */
export function indicatorPastSql(def: DashboardIndicator, past: Date): Prisma.Sql {
  if (def.kind !== "valid") return Prisma.sql`FALSE`;
  const excluded =
    def.excluded.length > 0
      ? Prisma.sql`AND NOT ${validSql(def.excluded, past, past)}`
      : Prisma.empty;
  return Prisma.sql`(${presentSql(past)} AND ${validSql(def.required, past, past)} ${excluded})`;
}

/**
 * Counted today, but no training that makes her count lasts more than
 * `alertDays` days (« expirent bientôt »). `valid` only.
 */
export function expiringSql(def: DashboardIndicator, day: Date, alertDays: number): Prisma.Sql {
  if (def.kind !== "valid") return Prisma.sql`FALSE`;
  const after = new Date(day.getTime() + (alertDays + 1) * 86_400_000);
  return Prisma.sql`(${indicatorSql(def, day)} AND NOT ${validSql(def.required, after)})`;
}

/** Counted today and holding one of the detail codes (« dont PSE2 »). */
export function detailSql(def: DashboardIndicator, day: Date): Prisma.Sql | null {
  if (!def.detail) return null;
  return Prisma.sql`(${indicatorSql(def, day)} AND ${validSql(def.detail.codes, day)})`;
}
