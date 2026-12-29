import { z } from "zod";
import { isoDay } from "./personForms";

/* Forms of a trainee (`/parcours/stagiaires`), shared by the actions and the tests. */

const id = z.string().min(1).max(40);

/** « Découverte du matériel »: planned, done, or neither. */
export const gearSchema = z.discriminatedUnion("step", [
  z.object({ personId: id, step: z.literal("PLANNED"), on: isoDay }),
  z.object({ personId: id, step: z.literal("DONE"), on: isoDay }),
  z.object({ personId: id, step: z.literal("CLEARED") }),
]);

/** « Choisir un poste ». */
export const placeSchema = z.object({ personId: id, missionId: id });

/** « Suivre jusqu'au PSE », « Ne vise pas le PSE ». */
export const trackSchema = z.object({ personId: id });
