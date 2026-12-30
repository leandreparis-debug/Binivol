import { withAudit, SYSTEM_ACTOR } from "../audit";
import { automationSettings } from "../automationSettings";
import type { Db } from "../db";
import { attestationFiled } from "../dossier/signing";
import { errorKind } from "../errors";
import { eraseIfReady, erasureOverdue, markedOldestFirst } from "../sensitive";
import type { StorageService } from "../storage/types";

/** At most this many erasures tried in one run. Those who only wait are not counted. */
const PER_RUN = 100;

/** Numbers only: never who, nor until when a minor's birth is kept. */
export interface RetrySummary {
  erased: number;
  /** Marked, something is owed, and something is still missing. */
  waiting: number;
  failed: number;
}

/**
 * Tries again the erasures that wait (ADR-084): an attestation filed late, a
 * link that ended, a minor who is 18 today. Only for people who carry the mark,
 * the oldest first, one transaction each. It marks nobody and decides nothing:
 * `eraseIfReady` does. Null while the setting is OFF: no sensitive table is read.
 * Never throws: the rest of the daily task goes on.
 */
export async function retryErasures(
  db: Db,
  storage: () => StorageService,
  now: Date,
): Promise<RetrySummary | null> {
  const summary: RetrySummary = { erased: 0, waiting: 0, failed: 0 };
  const failure = (error: unknown) => {
    summary.failed += 1;
    console.error(`[binivol] Effacement en échec : ${errorKind(error)}`);
  };
  let marked: string[];
  try {
    if ((await automationSettings(db)).sensitiveErasure !== "ON") return null;
    marked = await markedOldestFirst(db);
  } catch (error) {
    failure(error);
    return summary;
  }
  let tried = 0;
  for (const personId of marked) {
    try {
      const owed = await erasureOverdue(db, personId, now, storage());
      if (!owed) continue;
      if (owed.reason !== "READY" && owed.reason !== "LATE") {
        summary.waiting += 1;
        continue;
      }
      if (tried === PER_RUN) continue;
      tried += 1;
      const filed = await attestationFiled(db, storage(), personId);
      const outcome = await withAudit(db, SYSTEM_ACTOR, (tx, audit) =>
        eraseIfReady(tx, audit, personId, filed, now),
      );
      if (outcome.status === "WAITING") summary.waiting += 1;
      if (outcome.status === "DONE" && (outcome.address || outcome.birth || outcome.contacts))
        summary.erased += 1;
    } catch (error) {
      failure(error);
    }
  }
  return summary;
}
