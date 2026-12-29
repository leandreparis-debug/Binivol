import { Prisma } from "@/generated/prisma/client";
import { withAudit, type Actor as AuditActor } from "../audit";
import type { Db, DbOrTx } from "../db";
import type { WarningCode } from "../warnings";

/**
 * Replaces old texts by codes, in the audit entries of the accepted warnings of
 * the trainings (`pnpm audit:clean-warnings`, docs/mise-en-service.md). Nothing
 * here returns nor logs a text.
 */

type OldCode = WarningCode | "SESSION_FULL" | "UNKNOWN";

/** The sentences of the old version. */
const SENTENCES: readonly [OldCode, RegExp][] = [
  ["FUTURE_DATE", /^La date de réussite \(.*\) est dans le futur\.$/],
  ["SESSION_FULL", /^La session est complète : /],
  ["NOT_PRESENT", / n'est pas présent\(e\) \(statut : .*\)\.$/],
  ["MISSING_PREREQUISITE", / valide à cette date \(prérequis de .*\)\.$/],
  ["DUPLICATE_SESSION", / a déjà une ligne .* le \d{2}\/\d{2}\/\d{4}\.$/],
];

export const codeOfMessage = (message: string): OldCode =>
  SENTENCES.find(([, sentence]) => sentence.test(message))?.[0] ?? "UNKNOWN";

/** Whatever is not a list of sentences is not kept either. */
const codesOf = (value: unknown): OldCode[] =>
  Array.isArray(value)
    ? value.map((item) => (typeof item === "string" ? codeOfMessage(item) : "UNKNOWN"))
    : ["UNKNOWN"];

/** Entries of the old version: no line named, and not yet `{ codes }`. */
const oldEntries = (db: DbOrTx, lock: Prisma.Sql) => db.$queryRaw<{ id: string; value: unknown }[]>`
  SELECT id, new_value AS value FROM audit_logs
  WHERE entity = 'TrainingRecord' AND field = 'acceptedWarnings' AND entity_id IS NULL
    AND new_value IS NOT NULL
    AND NOT (jsonb_typeof(new_value) = 'object' AND new_value ? 'codes')
  ORDER BY id ${lock}`;

export interface CleanupResult {
  entries: number;
  /** How many sentences of each kind. */
  codes: Partial<Record<OldCode, number>>;
  written: boolean;
}

/**
 * Counts by default; `write` rewrites, in one transaction, with one entry in the
 * audit. With an unknown text, it refuses: nothing is lost by mistake.
 */
export async function rewriteAcceptedWarnings(
  db: Db,
  actor: AuditActor,
  { write = false }: { write?: boolean } = {},
): Promise<CleanupResult> {
  return withAudit(db, actor, async (tx, audit) => {
    // Locked: a second run at the same moment waits, then finds nothing left.
    const rows = await oldEntries(tx, write ? Prisma.sql`FOR UPDATE` : Prisma.empty);
    const found = rows.map((r) => ({ id: r.id, codes: codesOf(r.value) }));
    const codes: CleanupResult["codes"] = {};
    for (const code of found.flatMap((r) => r.codes)) codes[code] = (codes[code] ?? 0) + 1;
    const unknown = codes.UNKNOWN ?? 0;
    if (write && unknown > 0)
      throw new Error(
        `Rien n'est écrit : ${unknown === 1 ? "1 texte n'est pas reconnu" : `${unknown} textes ne sont pas reconnus`}.`,
      );
    const written = write && found.length > 0;
    if (written) {
      // The log is append-only: opened for these updates only, as for a purge.
      await tx.$executeRawUnsafe("SET LOCAL binivol.allow_purge = 'on'");
      for (const r of found)
        await tx.$executeRaw`
          UPDATE audit_logs SET new_value = ${JSON.stringify({ codes: r.codes })}::jsonb
          WHERE id = ${r.id}`;
      await tx.$executeRawUnsafe("SET LOCAL binivol.allow_purge = 'off'");
      audit.log({
        action: "UPDATE",
        entity: "AuditLog",
        field: "acceptedWarnings",
        newValue: { count: found.length },
      });
    }
    return { entries: found.length, codes, written };
  });
}
