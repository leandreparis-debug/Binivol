import { Prisma } from "@/generated/prisma/client";
import type { SkillFilter } from "@/lib/directoryFilters";
import { ASKED_COURSES, firstOfYear, keptAliveCodes, SKILL_HELD_BY } from "./qualification";

/**
 * « Holds a skill » in SQL, on `persons p`: the only definition behind
 * « avec », « sans », the counts of the skills and the indicators of Chiffres. Exact mirror of
 * `isValidState(heldState(…))` and `functionState(…)`
 * (`qualification.ts`), tested against them on the seed: change both together.
 */

const heldBy = (code: string) => SKILL_HELD_BY[code] ?? [code];

/**
 * She passed what `code` keeps alive (`KEEPS_ALIVE`: the PSE for an FCPSE), on
 * `p`; true for any other code. Mirror of `lacksKept`, which it negates.
 */
export function keepsAliveSql(code: string, obtainedBy?: Date): Prisma.Sql {
  const kept = keptAliveCodes(code);
  if (kept.length === 0) return Prisma.sql`TRUE`;
  return Prisma.sql`p.id IN (
    SELECT k.person_id FROM training_records k JOIN reference_items kr ON kr.id = k.reference_id
    WHERE kr.code = ANY(${[...kept]}::text[])
      AND k.result = 'PASSED'::"TrainingResult" AND k.cancelled_at IS NULL
      ${obtainedBy ? Prisma.sql`AND (k.date IS NULL OR k.date <= ${obtainedBy}::date)` : Prisma.empty})`;
}

/**
 * The passes that count for each person, among `codes`, the trainings one skill
 * is held through, as rows `(person_id, expires_at)`: of each training the most
 * recent dated one, an undated one only when nothing is dated in any of them.
 * Several passes of the same day all count.
 * `obtainedBy`: only what was already obtained on that day.
 */
function countingPassSql(codes: readonly string[], obtainedBy?: Date): Prisma.Sql {
  const obtained = (alias: "t" | "later") =>
    obtainedBy
      ? Prisma.sql`AND (${Prisma.raw(alias)}.date IS NULL OR ${Prisma.raw(alias)}.date <= ${obtainedBy}::date)`
      : Prisma.empty;
  return Prisma.sql`
    SELECT t.person_id, t.expires_at
    FROM training_records t JOIN reference_items r ON r.id = t.reference_id
    WHERE r.code = ANY(${[...codes]}::text[])
      AND t.result = 'PASSED'::"TrainingResult" AND t.cancelled_at IS NULL ${obtained("t")}
      AND NOT EXISTS (
        SELECT 1 FROM training_records later JOIN reference_items lr ON lr.id = later.reference_id
        WHERE later.person_id = t.person_id
          AND (lr.id = t.reference_id OR (t.date IS NULL AND lr.code = ANY(${[...codes]}::text[])))
          AND later.result = 'PASSED'::"TrainingResult" AND later.cancelled_at IS NULL
          AND later.date IS NOT NULL AND (t.date IS NULL OR later.date > t.date)
          ${obtained("later")})`;
}

/** The appointments to a function of `codes` in progress on `day`, as rows `(person_id, end_date)`. */
function currentAppointmentSql(codes: readonly string[], day: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT a.person_id, a.end_date FROM appointments a JOIN reference_items r ON r.id = a.reference_id
    WHERE r.code = ANY(${[...codes]}::text[]) AND a.cancelled_at IS NULL
      AND (a.start_date IS NULL OR a.start_date <= ${day}::date)
      AND (a.end_date IS NULL OR a.end_date >= ${day}::date)`;
}

/**
 * The person holds `code` on `day`: her most recent pass is not expired (a
 * dated pass wins over an undated one), or she has the function on that day.
 * An unknown code matches nobody. A yearly course counts only for who passed
 * the training it keeps alive. `obtainedBy`: with only the passes already
 * obtained on that day, to look at the past.
 *
 * The holders are read once per skill (`IN`, not a subquery per person): ten
 * skills on both sides stay fast on 1,000 people.
 */
export function heldSql(code: string, day: Date, obtainedBy?: Date): Prisma.Sql {
  const codes = heldBy(code);
  return Prisma.sql`(
    (p.id IN (
      SELECT pass.person_id FROM (${countingPassSql(codes, obtainedBy)}) pass
      WHERE pass.expires_at IS NULL OR pass.expires_at >= ${day}::date)
      AND ${keepsAliveSql(code, obtainedBy)})
    OR p.id IN (SELECT job.person_id FROM (${currentAppointmentSql(codes, day)}) job))`;
}

/** What `code` keeps alive was passed in the year of `day`: no course before next year. */
const baseOfThisYearSql = (code: string, day: Date) => Prisma.sql`p.id IN (
    SELECT k.person_id FROM training_records k JOIN reference_items kr ON kr.id = k.reference_id
    WHERE kr.code = ANY(${[...keptAliveCodes(code)]}::text[])
      AND k.result = 'PASSED'::"TrainingResult" AND k.cancelled_at IS NULL
      AND k.date >= ${firstOfYear(day)}::date)`;

/** A yearly course, still active, is due, a date taken or not. Mirror of `yearlyCourse`. */
export function courseDueSql(day: Date): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    ASKED_COURSES.map(
      ({ code }) => Prisma.sql`(${keepsAliveSql(code)} AND NOT ${baseOfThisYearSql(code, day)}
        AND NOT ${heldSql(code, day)}
        AND EXISTS (SELECT 1 FROM reference_items ri WHERE ri.code = ${code} AND ri.active))`,
    ),
    " OR ",
  )})`;
}

/** Scalar: the last day on which she holds one of `codes`, when it is known. */
export function heldUntilSql(codes: readonly string[], day: Date): Prisma.Sql {
  if (codes.length === 0) return Prisma.sql`NULL::date`;
  const days = codes
    .map((code) => ({ code, all: heldBy(code) }))
    .map(
      ({ code, all }) => Prisma.sql`
      SELECT pass.expires_at AS day FROM (${countingPassSql(all)}) pass
      WHERE pass.person_id = p.id AND ${keepsAliveSql(code)}
      UNION ALL
      SELECT job.end_date FROM (${currentAppointmentSql(all, day)}) job WHERE job.person_id = p.id`,
    );
  return Prisma.sql`(SELECT max(until.day) FROM (${Prisma.join(days, " UNION ALL ")}) until)`;
}

/**
 * The conditions of « avec » (all of them, or any) and « sans » (at least one
 * missing, or none held). Empty without any skill chosen.
 */
export function skillsSql(
  filters: { avec: SkillFilter; sans: SkillFilter },
  day: Date,
): Prisma.Sql[] {
  const held = ({ codes }: SkillFilter, every: boolean) =>
    Prisma.sql`(${Prisma.join(
      codes.map((code) => heldSql(code, day)),
      every ? " AND " : " OR ",
    )})`;
  const { avec, sans } = filters;
  return [
    ...(avec.codes.length > 0 ? [held(avec, !avec.any)] : []),
    ...(sans.codes.length > 0 ? [Prisma.sql`NOT ${held(sans, !sans.any)}`] : []),
  ];
}
