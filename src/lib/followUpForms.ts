import { z } from "zod";

/* Forms of the follow-ups and the B3 (step 11), shared by the actions and the tests. */

const id = z.string().min(1).max(40);
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide.")
  .transform((v) => new Date(`${v}T00:00:00.000Z`));
const optionalDay = z
  .string()
  .optional()
  .transform((v) => (v ?? "").trim())
  .pipe(z.union([z.literal("").transform(() => null), isoDay]));

export const completeFollowUpSchema = z.object({
  followUpId: id,
  doneAt: isoDay,
  summary: z
    .string()
    .max(2000, "Le compte rendu fait 2 000 caractères au plus.")
    .optional()
    .transform((v) => (v ?? "").trim() || null),
  nextDate: optionalDay,
  /** « Suivi »: a next point in 3 or 6 months is not an annual one. */
  nextKind: z.enum(["ANNUAL", "OTHER"]).optional(),
  /** The date of the point on the screen, when it must not have moved since. */
  seenDate: isoDay.optional(),
});

/** `seenDate`: the open point shown on the screen, empty when there was none. */
export const planFollowUpSchema = z.object({
  personId: id,
  date: isoDay,
  seenDate: optionalDay,
});

/** « Encadre des mineurs », ticked or unticked on the page: the B3 is asked only when it is. */
export const minorSupervisorSchema = z.object({ personId: id, supervises: z.boolean() });

/** One box ticked or unticked on the page: « B3 vu », « Autorisation de conduite ». */
export const yearlyCheckSchema = z.object({
  personId: id,
  kind: z.enum(["B3", "DRIVING"]),
  /** The year the page showed: refused once it is over. */
  year: z.number().int(),
  checked: z.boolean(),
});
export type YearlyCheckInput = z.infer<typeof yearlyCheckSchema>;
