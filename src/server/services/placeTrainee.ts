import { toParisDay } from "@/lib/dates";
import type { Db } from "../db";
import { DomainError } from "../errors";
import type { Actor } from "../policy/types";
import { missionDetail, registerPeople, saveAttendance } from "./missions";
import { openTraineeIds } from "./trainees";

/**
 * Temporary: `placeTrainee` of `services/missions.ts` (task 2 of lot 6) does it
 * in one transaction, with the same signature. At the merge, delete this file
 * and import that one.
 *
 * Puts a trainee on a post to come, as a trainee.
 */
export async function placeTrainee(
  db: Db,
  actor: Actor,
  input: { personId: string; missionId: string },
  today: Date = toParisDay(),
): Promise<void> {
  const { personId, missionId } = input;
  const mission = await missionDetail(db, actor, missionId, today);
  if (mission?.type !== "POSTE" || mission.date.getTime() < today.getTime())
    throw new DomainError("INVALID_DATA", "Choisis un poste à venir.");
  if (!(await openTraineeIds(db, [personId], today)).has(personId))
    throw new DomainError("INVALID_DATA", "Son parcours n'est plus ouvert. Recharge la page.");
  await registerPeople(db, actor, { missionId, personIds: [personId] }, today);
  const line = await db.missionAttendance.findFirstOrThrow({
    where: { missionId, personId, removedAt: null },
  });
  if (line.role === "TRAINEE") return;
  await saveAttendance(
    db,
    actor,
    {
      missionId,
      lines: [
        {
          attendanceId: line.id,
          from: line.state,
          fromRole: line.role,
          fromMinutes: line.minutes,
          state: line.state,
          role: "TRAINEE",
          minutes: line.minutes,
        },
      ],
    },
    today,
  );
}
