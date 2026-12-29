import { withAudit } from "../audit";
import type { Db, DbOrTx } from "../db";
import { clearFinalMailDate, finalMailEvidence, SIGNED_KINDS } from "../dossier/signing";
import { ENCLOSURES } from "../pdf/templates";

/**
 * One-time correction (« Passage au lot 10 », docs/mise-en-service.md).
 * Before lot 10, `finalMailSentAt` was filled even when `MAIL_DRIVER=log` only
 * logged the e-mail. The date is cleared when the database itself proves that
 * **no** e-mail of the dossier ever left, never from a date alone.
 *
 * Every send left a trace: one at the countersignature, then one audit entry
 * per « Renvoyer l'e-mail ». Every logged e-mail left an `outbound_mails` row
 * whose attachments have the exact names and sizes of the filed documents.
 * As many logged e-mails as sends, the last one not older than the date:
 * everything was logged. Anything else is left as it is, and counted.
 */

export interface FinalMailDatesReport {
  /** Complete dossiers with a sending date. */
  dated: number;
  /** Proved: every e-mail was logged, none left. */
  logged: number;
  /** No proof: the date stays. Internal ids of these dossiers, to find them. */
  unknown: string[];
  cleared: number;
}

const ENCLOSED = new Set<string>(Object.values(ENCLOSURES).map((e) => e.file));

const fileKey = (name: unknown, size: unknown) => JSON.stringify([name, size]);

/** The signed documents of a logged e-mail, without the enclosures. */
function filesOf(attachments: unknown): string[] {
  if (!Array.isArray(attachments)) return [];
  return (attachments as { filename?: unknown; size?: unknown }[])
    .filter((a) => typeof a.filename !== "string" || !ENCLOSED.has(a.filename))
    .map((a) => fileKey(a.filename, a.size));
}

async function inspect(db: DbOrTx) {
  const { rows, documents, resends, mails } = await finalMailEvidence(db);
  const ids = rows.map((r) => r.id);

  const kindsOf = new Map<string, Map<string, string>>(ids.map((id) => [id, new Map()]));
  for (const d of documents) {
    if (d.submissionId) kindsOf.get(d.submissionId)?.set(fileKey(d.fileName, d.sizeBytes), d.kind);
  }
  const loggedAt = new Map<string, Date[]>();
  for (const mail of mails) {
    const files = filesOf(mail.attachments);
    if (files.length !== SIGNED_KINDS.length) continue;
    const owners = ids.filter(
      (id) =>
        new Set(files.map((f) => kindsOf.get(id)?.get(f) ?? null)).size === SIGNED_KINDS.length &&
        files.every((f) => kindsOf.get(id)?.has(f)),
    );
    const [owner] = owners;
    if (owner === undefined || owners.length > 1) continue;
    loggedAt.set(owner, [...(loggedAt.get(owner) ?? []), mail.createdAt]);
  }

  const proved = rows.flatMap(({ id, finalMailSentAt }) => {
    if (!finalMailSentAt) return [];
    const sends = 1 + resends.filter((e) => e.entityId === id && e.newValue !== "échec").length;
    const dates = loggedAt.get(id) ?? [];
    const allLogged =
      dates.length >= sends && dates.some((d) => d.getTime() >= finalMailSentAt.getTime());
    return allLogged ? [{ id, finalMailSentAt }] : [];
  });
  const known = new Set(proved.map((p) => p.id));
  return { dated: rows.length, proved, unknown: ids.filter((id) => !known.has(id)) };
}

/** Counts, and with `write` clears the proved dates (one audit entry each, no name). */
export async function clearLoggedMailDates(
  db: Db,
  { write }: { write: boolean },
): Promise<FinalMailDatesReport> {
  const report = (found: Awaited<ReturnType<typeof inspect>>, cleared: number) => ({
    dated: found.dated,
    logged: found.proved.length,
    unknown: found.unknown,
    cleared,
  });
  if (!write) return report(await inspect(db), 0);
  return withAudit(db, { userId: null, label: "CLI" }, async (tx, audit) => {
    const found = await inspect(tx);
    let cleared = 0;
    for (const { id, finalMailSentAt } of found.proved) {
      // Sent for real in the meantime: the date changed, it stays.
      if (!(await clearFinalMailDate(tx, id, finalMailSentAt))) continue;
      cleared += 1;
      audit.log({
        action: "UPDATE",
        entity: "DossierSubmission",
        entityId: id,
        field: "finalMailSentAt",
        oldValue: finalMailSentAt,
      });
    }
    return report(found, cleared);
  });
}
