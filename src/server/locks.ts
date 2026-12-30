import type { Tx } from "./db";

/**
 * Locks shared by everything that moves an arrival. **One order everywhere**:
 * the follow-up lock, the applications by id, then the dossier, the person and
 * her sensitive row, and last her track (`trainees.ts`). An erasure (ADR-084)
 * takes the person first, but it never waits for a dossier.
 */

/**
 * One writer at a time on the points of a person. Taken before any row is
 * locked in the transaction, by every writer: otherwise two could deadlock.
 */
export const lockFollowUps = (tx: Tx, personId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`followup:${personId}`}))`;

/** The follow-up lock, then every application of the person. Before any other row of hers. */
export async function lockArrival(tx: Tx, personId: string): Promise<void> {
  await lockFollowUps(tx, personId);
  await tx.$queryRaw`
    SELECT id FROM candidacies WHERE person_id = ${personId} ORDER BY id FOR UPDATE`;
}
