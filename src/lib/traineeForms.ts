import { z } from "zod";
import { isoDay } from "./personForms";

/* Forms of a trainee (`/parcours/stagiaires`), shared by the actions and the tests. */

const id = z.string().min(1).max(40);

/** The gear as the window showed it. */
const seen = z.object({ state: z.enum(["MISSING", "PLANNED", "DONE"]), on: isoDay.nullable() });

/** « Découverte du matériel »: planned, done, or neither. */
export const gearSchema = z.discriminatedUnion("step", [
  z.object({ personId: id, step: z.literal("PLANNED"), on: isoDay, seen }),
  z.object({ personId: id, step: z.literal("DONE"), on: isoDay, seen }),
  z.object({ personId: id, step: z.literal("CLEARED"), seen }),
]);

/** « Choisir un poste ». */
export const placeSchema = z.object({ personId: id, missionId: id });

/** « Suivre jusqu'au PSE », « Ne vise pas le PSE ». */
export const trackSchema = z.object({ personId: id });
