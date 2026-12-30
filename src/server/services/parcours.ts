import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { can } from "../policy/can";
import type { Actor, PersonFacts } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
import { heldSql } from "../skillSql";
import { listMissions, type MissionRow } from "./missions";
import { inTrackSql } from "./trainees";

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

/** Trainees active or paused: the total of `traineeBoard`. */
export async function openTraineeCount(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<number> {
  const { newVolunteerMonths } = await numericSettings(db);
  const visible = visibleSql(actor, "trainee.manage", { day, newVolunteerMonths });
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM persons p
    WHERE ${visible} AND ${inTrackSql(day)}
      AND p.status NOT IN ('SUSPENDED'::"PersonStatus", 'INACTIVE'::"PersonStatus")`;
  return Number(rows[0]?.n ?? 0);
}

/** « Suivre jusqu'au PSE » makes sense: what `startTrack` accepts, and no open track yet. */
export async function canFollowToPse(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  day: Date = toParisDay(),
): Promise<boolean> {
  if (facts.archived || (facts.status !== "ACTIVE" && facts.status !== "PAUSED")) return false;
  if (!can(actor, "trainee.manage", { person: facts }).allowed) return false;
  const rows = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM persons p
    WHERE p.id = ${personId} AND NOT ${inTrackSql(day)} AND NOT ${heldSql("PSE", day)}`;
  return rows.length > 0;
}

/** The posts a trainee can be put on, the nearest first. */
export async function comingPosts(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<MissionRow[]> {
  const { toConfirm, upcoming } = await listMissions(
    db,
    actor,
    { type: "POSTE", pastLimit: 0 },
    day,
  );
  // Today's mission is « to confirm » as soon as somebody is on it.
  return [...toConfirm.filter((m) => m.date.getTime() === day.getTime()), ...upcoming].filter(
    (m) => m.status !== "CANCELLED",
  );
}
