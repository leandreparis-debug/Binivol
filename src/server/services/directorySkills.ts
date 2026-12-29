import { Prisma } from "@/generated/prisma/client";
import { toParisDay } from "@/lib/dates";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { skillLabels } from "@/lib/skillLabel";
import type { DbOrTx } from "../db";
import { authorize, canSome } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
import { heldSql } from "../skillSql";
import { directoryConditions } from "./directory";

export interface SkillOption {
  code: string;
  label: string;
}

/**
 * The skills offered by « Avec » and « Sans »: every active training or
 * function, the most held first among the people of the default directory.
 * Two queries, whatever the number of skills.
 */
export async function skillOptions(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<SkillOption[]> {
  if (!canSome(actor, "person.directory.read")) authorize(actor, "person.directory.read");
  const [skills, settings] = await Promise.all([
    db.referenceItem.findMany({
      where: { active: true },
      orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
      select: { code: true, label: true },
    }),
    numericSettings(db),
  ]);
  if (skills.length === 0) return [];
  const ctx = { day, ...settings };
  const conditions = [
    ...directoryConditions(actor, parseDirectoryQuery({}), ctx),
    visibleSql(actor, "training.read", ctx),
  ];
  const counts = skills.map(
    ({ code }) => Prisma.sql`count(*) FILTER (WHERE ${heldSql(code, day)})::int`,
  );
  const [row] = await db.$queryRaw<{ held: number[] }[]>`
    SELECT ARRAY[${Prisma.join(counts)}] AS held
    FROM persons p WHERE ${Prisma.join(conditions, " AND ")}`;
  return skills
    .map((skill, i) => ({ skill, held: row?.held[i] ?? 0 }))
    .sort((a, b) => b.held - a.held)
    .map(({ skill }) => skill);
}

/** How each skill reads on screen, by code; the inactive ones too, people may still hold them. */
export async function skillNames(db: DbOrTx): Promise<Record<string, string>> {
  return skillLabels(await db.referenceItem.findMany({ select: { code: true, label: true } }));
}
