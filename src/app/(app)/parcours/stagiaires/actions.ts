"use server";

import { revalidatePath } from "next/cache";
import { toParisDay } from "@/lib/dates";
import { gearSchema, placeSchema, trackSchema } from "@/lib/traineeForms";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { DomainError } from "@/server/errors";
import { loadPersonFacts } from "@/server/policy/facts";
import { placeTrainee } from "@/server/services/missions";
import { setGear, startTrack, stopTrack } from "@/server/services/trainees";

/* The track of a trainee. Her trainings go through `formations/actions.ts`. */

const refresh = () => {
  revalidatePath("/parcours", "layout");
  revalidatePath("/benevoles/[ref]", "page");
};

async function personResource({ personId }: { personId: string }) {
  const facts = await loadPersonFacts(getDb(), personId, toParisDay());
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  return { person: facts };
}

export const setGearAction = defineAction({
  action: "trainee.manage",
  input: gearSchema,
  resource: personResource,
  handler: async ({ input, actor }) => {
    await setGear(getDb(), actor, input);
    refresh();
    return null;
  },
});

/** « Suivre jusqu'au PSE », from the person page. */
export const startTrackAction = defineAction({
  action: "trainee.manage",
  input: trackSchema,
  resource: personResource,
  handler: async ({ input, actor }) => {
    await startTrack(getDb(), actor, input);
    refresh();
    return null;
  },
});

/** « Ne vise pas le PSE ». */
export const stopTrackAction = defineAction({
  action: "trainee.manage",
  input: trackSchema,
  resource: personResource,
  handler: async ({ input, actor }) => {
    await stopTrack(getDb(), actor, input);
    refresh();
    return null;
  },
});

export const placeTraineeAction = defineAction({
  action: "mission.manage",
  input: placeSchema,
  handler: async ({ input, actor }) => {
    await placeTrainee(getDb(), actor, input);
    refresh();
    revalidatePath("/benevoles/missions", "layout");
    return null;
  },
});
