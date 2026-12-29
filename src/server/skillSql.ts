import { Prisma } from "@/generated/prisma/client";
import type { SkillFilter } from "@/lib/directoryFilters";

/**
 * « Holds a skill » in SQL, on `persons p`: the only definition behind
 * « avec », « sans », the counts of the skills and the indicators of Chiffres. Exact mirror of
 * `isValidState(trainingState(…))` and `functionState(…)`
 * (`qualification.ts`), tested against them on the seed: change both together.
 */

/**
 * Skills held through another one. Any other code stands for itself: a PSC is
 * not deduced from a PSE, nor a PSE from an FCPSE.
 */
export const SKILL_HELD_BY: Readonly<Record<string, readonly string[]>> = {
  PSE: ["PSE", "PSE1", "PSE2"],
  PSE1: ["PSE1", "PSE2"],
};

const heldBy = (codes: readonly string[]) => [
  ...new Set(codes.flatMap((code) => SKILL_HELD_BY[code] ?? [code])),
];

/**
 * The pass that counts for each person and training of `codes`, as rows
 * `(person_id, expires_at)`: the most recent dated one, an undated one only
 * when nothing is dated. Several passes of the same day all count.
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
        SELECT 1 FROM training_records later
        WHERE later.person_id = t.person_id AND later.reference_id = t.reference_id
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
 * An unknown code matches nobody. `obtainedBy`: with only the passes already
 * obtained on that day, to look at the past.
 *
 * The holders are read once per skill (`IN`, not a subquery per person): ten
 * skills on both sides stay fast on 1,000 people.
 */
export function heldSql(code: string, day: Date, obtainedBy?: Date): Prisma.Sql {
  const codes = heldBy([code]);
  return Prisma.sql`(
    p.id IN (
      SELECT pass.person_id FROM (${countingPassSql(codes, obtainedBy)}) pass
      WHERE pass.expires_at IS NULL OR pass.expires_at >= ${day}::date)
    OR p.id IN (SELECT job.person_id FROM (${currentAppointmentSql(codes, day)}) job))`;
}

/** Scalar: the last day on which she holds one of `codes`, when it is known. */
export function heldUntilSql(codes: readonly string[], day: Date): Prisma.Sql {
  const all = heldBy(codes);
  return Prisma.sql`(
    SELECT max(until.day) FROM (
      SELECT pass.expires_at AS day FROM (${countingPassSql(all)}) pass WHERE pass.person_id = p.id
      UNION ALL
      SELECT job.end_date FROM (${currentAppointmentSql(all, day)}) job WHERE job.person_id = p.id
    ) until)`;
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
