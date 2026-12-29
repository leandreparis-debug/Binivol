import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";

/** Candidates in progress, archived people left out: the sum of the steps of `candidacyBoard`. */
export async function openCandidacyCount(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<number> {
  const { newVolunteerMonths } = await numericSettings(db);
  const visible = visibleSql(actor, "candidacy.manage", { day, newVolunteerMonths });
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM candidacies c JOIN persons p ON p.id = c.person_id
    WHERE ${visible} AND p.archived_at IS NULL AND c.closed_at IS NULL`;
  return Number(rows[0]?.n ?? 0);
}
