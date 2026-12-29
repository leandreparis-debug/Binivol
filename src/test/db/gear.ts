import type { Db } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { setGear, type GearInput } from "@/server/services/trainees";
import { gearStep } from "@/server/trainees";

type Change = GearInput extends infer G ? (G extends unknown ? Omit<G, "seen"> : never) : never;

/** « Découverte du matériel » from an up-to-date window. */
export async function saveGear(db: Db, actor: Actor, change: Change, day?: Date): Promise<void> {
  const track = await db.traineeTrack.findFirst({
    where: { personId: change.personId, endedOn: null },
  });
  const seen = gearStep(track ?? { gearPlannedOn: null, gearDoneOn: null });
  await setGear(db, actor, { ...change, seen } as GearInput, day);
}
