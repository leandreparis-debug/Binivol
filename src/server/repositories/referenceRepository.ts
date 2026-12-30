import type { DbOrTx } from "../db";
import { DERIVED_CODES } from "../qualification";
import type { SummaryReference } from "../trainingSummary";

/** The items a person may hold or have to do without any line of theirs. */
export async function coverableReferences(db: DbOrTx): Promise<SummaryReference[]> {
  const items = await db.referenceItem.findMany({
    where: { code: { in: [...DERIVED_CODES] } },
    select: { id: true, code: true, label: true, category: true, sortOrder: true },
  });
  return items.map(({ id, ...item }) => ({ referenceId: id, ...item }));
}
