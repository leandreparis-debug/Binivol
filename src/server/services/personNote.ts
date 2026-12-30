import type { SaveNote } from "@/lib/journalForms";
import { withAudit } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor } from "../policy/types";

/**
 * Note of a person page (`persons.notes`): one text, changed in place, on top of
 * every tab. Same care as the journal: masked in the audit log, in the GDPR
 * export, gone with the purge.
 */

export type NoteOutcome =
  /** `note`: as the page holds it now. */
  | { status: "saved"; note: string | null }
  /** Somebody else changed it meanwhile: nothing is written, here is hers. */
  | { status: "changed"; note: string | null; by: string | null };

/** Name of an account, for « Modifiée par ». */
export async function accountName(db: DbOrTx, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
  return user?.name ?? null;
}

/** The note, locked until the end of the transaction. */
async function lockNote(tx: Tx, personId: string) {
  const [row] = await tx.$queryRaw<{ notes: string | null; by: string | null }[]>`
    SELECT notes, notes_updated_by_id AS by FROM persons
    WHERE id = ${personId} FOR NO KEY UPDATE`;
  return row;
}

/** Writes the note, unless it is no longer the one `seen` on screen. */
export async function saveNote(db: Db, actor: Actor, input: SaveNote): Promise<NoteOutcome> {
  const { personId, note, seen } = input;
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "journal.write", { person: facts });
  return withAudit(
    db,
    { userId: actor.userId, label: actor.name },
    async (tx, audit): Promise<NoteOutcome> => {
      const before = await lockNote(tx, personId);
      if (!before) throw new DomainError("INVALID_DATA", "Personne introuvable.");
      if (before.notes === note) return { status: "saved", note };
      if (before.notes !== seen) {
        return { status: "changed", note: before.notes, by: await accountName(tx, before.by) };
      }
      await tx.person.update({
        where: { id: personId },
        data: {
          notes: note,
          notesUpdatedAt: new Date(),
          notesUpdatedById: actor.userId,
          updatedById: actor.userId,
        },
      });
      audit.updated("Person", personId, { notes: before.notes }, { notes: note });
      return { status: "saved", note };
    },
  );
}
