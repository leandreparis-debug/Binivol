import { toParisDay } from "@/lib/dates";
import { withAudit } from "../audit";
import { automationSettings } from "../automationSettings";
import type { Db } from "../db";
import { DomainError } from "../errors";
import { numericSettings } from "../settings";
import { purgeEligibleAt } from "../statusRules";

/**
 * `pnpm purge:dates` (docs/rgpd.md): people who left and have no purge date,
 * because the workbook import did not set it. Gives them the date of a normal
 * departure. Counts only by default; `write` saves, audited. Never purges
 * anybody. Safe to run again: only missing dates are filled.
 */
export interface PurgeDatesResult {
  /** People who left (always with a departure date: database check) and have no purge date. */
  missing: number;
  /** Among them, those whose retention is already over: they will be listed for purge. */
  alreadyDue: number;
  written: number;
}

export async function fillPurgeDates(
  db: Db,
  { write = false, today = toParisDay() }: { write?: boolean; today?: Date } = {},
): Promise<PurgeDatesResult> {
  return withAudit(db, { userId: null, label: "CLI" }, async (tx, audit) => {
    if (write && (await automationSettings(tx)).purgeMode !== "MANUAL") {
      throw new DomainError(
        "INVALID_DATA",
        "La purge est en mode automatique : ces fiches pourraient être supprimées sans validation. Repasse en mode manuel dans « Paramètres de l'unité locale », puis recommence.",
      );
    }
    const { retentionYears } = await numericSettings(tx);
    const left = await tx.person.findMany({
      where: { status: "LEFT", purgeEligibleAt: null },
      select: { id: true, leftAt: true },
      // Locked by the updates in id order, as the missions do (`missions.ts`): no deadlock.
      orderBy: { id: "asc" },
    });
    const result = { missing: 0, alreadyDue: 0, written: 0 };
    for (const { id, leftAt } of left) {
      if (!leftAt) continue;
      const date = purgeEligibleAt(leftAt, retentionYears);
      result.missing += 1;
      if (date <= today) result.alreadyDue += 1;
      if (!write) continue;
      // Re-checked by the database: someone may have changed the person meanwhile.
      const { count } = await tx.person.updateMany({
        where: { id, status: "LEFT", leftAt, purgeEligibleAt: null },
        data: { purgeEligibleAt: date },
      });
      if (count === 0) continue;
      audit.updated("Person", id, { purgeEligibleAt: null }, { purgeEligibleAt: date });
      result.written += 1;
    }
    return result;
  });
}
