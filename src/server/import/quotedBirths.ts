import type { Prisma } from "@/generated/prisma/client";
import type { AuditRecorder } from "../audit";
import type { DbOrTx, Tx } from "../db";
import type { ImportReport } from "./report";
import { storedReport } from "./service";

/**
 * Reports of old imports that quote a birth cell nobody could read (ADR-084).
 * While addresses and births are erased, new reports no longer quote it
 * (`takeBirth`); `pnpm sensitive:erase` masks those already kept.
 */

const QUOTED = /^Date de naissance : Date illisible «[\s\S]*$/;
const MASKED = "Date de naissance : Date illisible, laissée vide.";

const quotes = (report: ImportReport | null) =>
  (report?.issues ?? []).some((i) => QUOTED.test(i.message));

/** An import going on writes its report when it ends. */
const FINISHED = { status: { not: "RUNNING" } } as const;

/** How many reports quote a birth. */
export async function countQuotedBirths(db: DbOrTx): Promise<number> {
  const runs = await db.importRun.findMany({ where: FINISHED, select: { report: true } });
  return runs.filter((r) => quotes(storedReport(r.report))).length;
}

/** Masks these births, and nothing else. Returns the number of reports changed. */
export async function maskQuotedBirths(tx: Tx, audit: AuditRecorder): Promise<number> {
  const runs = await tx.importRun.findMany({
    where: FINISHED,
    select: { id: true, report: true },
  });
  let masked = 0;
  for (const { id, report: stored } of runs) {
    const report = storedReport(stored);
    if (!report || !quotes(report)) continue;
    const issues = report.issues.map((i) => ({ ...i, message: i.message.replace(QUOTED, MASKED) }));
    await tx.importRun.update({
      where: { id },
      data: { report: { ...report, issues } as unknown as Prisma.InputJsonValue },
    });
    audit.log({ action: "UPDATE", entity: "ImportRun", entityId: id, field: "maskedBirths" });
    masked += 1;
  }
  return masked;
}
