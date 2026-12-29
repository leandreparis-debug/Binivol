import { commentBodySchema } from "@/lib/journalForms";
import { withAudit } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { lockPersons } from "./trainingDates";

/**
 * Journal of a person: dated and signed comments. A comment is never edited:
 * it is taken off (`archivedAt`) and written again. The text is masked in the
 * audit log; it leaves the screen when taken off, stays in the GDPR export and
 * goes with the purge.
 */

const auditActor = (actor: Actor) => ({ userId: actor.userId, label: actor.name });
const unknownPerson = () => new DomainError("INVALID_DATA", "Personne introuvable.");
export const unknownComment = () =>
  new DomainError("INVALID_DATA", "Commentaire introuvable. Recharge la page.");

export interface JournalEntry {
  id: string;
  author: string;
  at: Date;
  body: string;
}

/** Live comments of a person, latest first, and how many there are in all. */
export async function personJournal(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  limit = 20,
): Promise<{ entries: JournalEntry[]; total: number }> {
  authorize(actor, "person.full.read", { person: facts });
  const where = { personId, archivedAt: null };
  const [rows, total] = await Promise.all([
    db.personComment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: { id: true, createdAt: true, body: true, author: { select: { name: true } } },
    }),
    db.personComment.count({ where }),
  ]);
  return {
    entries: rows.map((r) => ({ id: r.id, author: r.author.name, at: r.createdAt, body: r.body })),
    total,
  };
}

async function authorizeWriting(db: DbOrTx, actor: Actor, personId: string): Promise<void> {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw unknownPerson();
  authorize(actor, "journal.write", { person: facts });
}

/** She cannot be purged until the end of the transaction, or she already was. */
async function lockPerson(tx: Tx, personId: string): Promise<void> {
  if ((await lockPersons(tx, [personId])).length === 0) throw unknownPerson();
}

/** Adds a comment, on any person, archived or candidate included. */
export async function addComment(
  db: Db,
  actor: Actor,
  input: { personId: string; body: string },
): Promise<{ id: string }> {
  await authorizeWriting(db, actor, input.personId);
  const body = commentBodySchema.safeParse(input.body);
  if (!body.success) {
    throw new DomainError("INVALID_DATA", body.error.issues[0]?.message ?? "Commentaire invalide.");
  }
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockPerson(tx, input.personId);
    const comment = await tx.personComment.create({
      data: { personId: input.personId, authorId: actor.userId, body: body.data },
    });
    audit.created("PersonComment", comment.id, comment);
    return { id: comment.id };
  });
}

/** « Retirer », by any responsible. Taking off twice changes nothing. */
export async function archiveComment(
  db: Db,
  actor: Actor,
  input: { commentId: string },
): Promise<void> {
  const personId = await commentPerson(db, input.commentId);
  if (!personId) throw unknownComment();
  await authorizeWriting(db, actor, personId);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockPerson(tx, personId);
    const { count } = await tx.personComment.updateMany({
      where: { id: input.commentId, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: actor.userId },
    });
    if (count > 0) audit.archived("PersonComment", input.commentId);
  });
}

/** Person of a comment (resource of the action). */
export async function commentPerson(db: DbOrTx, commentId: string): Promise<string | null> {
  const row = await db.personComment.findUnique({
    where: { id: commentId },
    select: { personId: true },
  });
  return row?.personId ?? null;
}
