import type { DbOrTx } from "./db";

/**
 * Trainee pathways, as the rest of the server sees them. The pathways arrive
 * with lot 6 of the redesign, which only replaces the body of
 * `openTraineeIds()`: until then nobody is a trainee.
 */

/** Core module asked of trainees only (« Gestes qui sauvent »). */
const TRAINEE_ONLY_CODE = "GQS";

/** People with an open trainee pathway, among `personIds` when given. */
export function openTraineeIds(
  _db: DbOrTx,
  _personIds?: readonly string[],
): Promise<ReadonlySet<string>> {
  return Promise.resolve(new Set<string>());
}

/** Core codes expected of a person: without the GQS when she is not a trainee. */
export function coreCodesFor(codes: readonly string[], trainee: boolean): string[] {
  return codes.filter((code) => trainee || code !== TRAINEE_ONLY_CODE);
}
