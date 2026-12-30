import type { DbOrTx } from "../db";
import { ASKED_COURSES, DERIVED_CODES } from "../qualification";
import type { SummaryReference } from "../trainingSummary";

/** The items a person may hold or have to do without any line of theirs. An inactive course is asked of nobody. */
export async function coverableReferences(db: DbOrTx): Promise<SummaryReference[]> {
  const items = await db.referenceItem.findMany({
    where: {
      code: { in: [...DERIVED_CODES] },
      NOT: { active: false, code: { in: ASKED_COURSES.map((c) => c.code) } },
    },
    select: { id: true, code: true, label: true, category: true, sortOrder: true },
  });
  return items.map(({ id, ...item }) => ({ referenceId: id, ...item }));
}
