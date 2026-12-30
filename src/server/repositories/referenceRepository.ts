import type { DbOrTx } from "../db";
import { SKILL_HELD_BY } from "../qualification";
import type { SummaryReference } from "../trainingSummary";

/** The items a person may hold through another training, without any line of theirs. */
export async function coverableReferences(db: DbOrTx): Promise<SummaryReference[]> {
  const items = await db.referenceItem.findMany({
    where: { code: { in: Object.keys(SKILL_HELD_BY) } },
    select: { id: true, code: true, label: true, category: true, sortOrder: true },
  });
  return items.map(({ id, ...item }) => ({ referenceId: id, ...item }));
}
