import { Prisma } from "@/generated/prisma/client";
import type { SkillFilter } from "@/lib/directoryFilters";

/**
 * « Holds a skill » in SQL, on `persons p`: the only definition behind
 * « avec », « sans » and the counts of the skills. Exact mirror of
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

/**
 * The person holds `code` on `day`: her most recent pass is not expired (a
 * dated pass wins over an undated one), or she has the function on that day.
 * An unknown code matches nobody.
 *
 * The holders are read once per skill (`IN`, not a subquery per person): ten
 * skills on both sides stay fast on 1,000 people.
 */
export function heldSql(code: string, day: Date): Prisma.Sql {
  const codes = [...(SKILL_HELD_BY[code] ?? [code])];
  return Prisma.sql`(
    p.id IN (
      SELECT t.person_id FROM training_records t JOIN reference_items r ON r.id = t.reference_id
      WHERE r.code = ANY(${codes}::text[])
        AND t.result = 'PASSED'::"TrainingResult" AND t.cancelled_at IS NULL
        AND (t.date IS NULL OR t.expires_at IS NULL OR t.expires_at >= ${day}::date)
        AND NOT EXISTS (
          SELECT 1 FROM training_records later
          WHERE later.person_id = t.person_id AND later.reference_id = t.reference_id
            AND later.result = 'PASSED'::"TrainingResult" AND later.cancelled_at IS NULL
            AND later.date IS NOT NULL AND (t.date IS NULL OR later.date > t.date)))
    OR p.id IN (
      SELECT a.person_id FROM appointments a JOIN reference_items r ON r.id = a.reference_id
      WHERE r.code = ANY(${codes}::text[]) AND a.cancelled_at IS NULL
        AND (a.start_date IS NULL OR a.start_date <= ${day}::date)
        AND (a.end_date IS NULL OR a.end_date >= ${day}::date)))`;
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
