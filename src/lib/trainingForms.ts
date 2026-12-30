import { z } from "zod";
import { ReferenceCategory, TrainingResult } from "@/generated/prisma/enums";

/**
 * Inputs of the trainings and appointments actions (step 10). Client-safe.
 * Dates are `AAAA-MM-JJ` (calendar days, 00:00 UTC once parsed).
 */

const id = z.string().min(1).max(40);
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (JJ/MM/AAAA).")
  .transform((v) => new Date(`${v}T00:00:00.000Z`));
const optionalDay = z
  .string()
  .optional()
  .transform((v) => (v ?? "").trim())
  .pipe(z.union([z.literal("").transform(() => null), isoDay]));
const text = (max: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const t = (v ?? "").trim();
      return t === "" ? null : t.slice(0, max);
    });
const reason = z.string().trim().min(3, "Le motif est obligatoire.").max(500);

/** An optional whole number typed in a text field (« » → null). */
const optionalInt = (min: number, max: number, message: string) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      const t = (v ?? "").trim();
      if (t === "") return null;
      const n = Number(t);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return n;
    });

export const ENTRY_RESULTS = ["REGISTERED", "PASSED", "FAILED", "ABSENT", "TO_CONFIRM"] as const;

export const groupEntrySchema = z
  .object({
    referenceId: id,
    date: optionalDay,
    result: z.enum(ENTRY_RESULTS, { error: "Choisis un résultat." }),
    personIds: z.array(id).min(1, "Choisis au moins une personne.").max(60),
    sessionId: id.nullable().optional(),
    seenDate: isoDay.nullable().optional(),
    place: text(120),
    comment: text(500),
    acceptedWarnings: z.string().max(4000).nullable().optional(),
  })
  // On a known date, the day displayed is required: no form can forget it.
  .refine((v) => !v.sessionId || v.seenDate, {
    message: "Recharge la page.",
    path: ["seenDate"],
  });

const dateFields = {
  startDate: isoDay,
  endDate: optionalDay,
  place: text(120),
  pegassUrl: z
    .string()
    .optional()
    .transform((v) => (v ?? "").trim())
    .pipe(z.union([z.literal("").transform(() => null), z.url("Lien invalide.")])),
};
const endsAfterStart = (v: { startDate: Date; endDate: Date | null }) =>
  !v.endDate || v.endDate >= v.startDate;
const endBeforeStart = { message: "La date de fin est avant la date de début.", path: ["endDate"] };

/** « Ajouter une date ». */
export const sessionSchema = z
  .object({ referenceId: id, ...dateFields })
  .refine(endsAfterStart, endBeforeStart);

/**
 * What the page displayed, sent back as it is: the write is refused when it is
 * no longer true. Required, so that no form forgets it.
 */
const seenDate = isoDay.nullable();
const seenResult = z.enum(Object.values(TrainingResult) as [TrainingResult, ...TrainingResult[]]);

/** « Modifier la date »: `id` is the date. */
export const editDateSchema = z
  .object({
    id,
    ...dateFields,
    seen: z.object({
      startDate: isoDay,
      endDate: seenDate,
      place: z.string().nullable(),
      pegassUrl: z.string().nullable(),
    }),
  })
  .refine(endsAfterStart, endBeforeStart);

/**
 * « Valider »: `id` is the training line. Obtained: the obtention date.
 * Otherwise the date of the training, required by the service when the line
 * has none.
 */
export const validateTrainingSchema = z.discriminatedUnion("outcome", [
  z.object({ id, outcome: z.literal("PASSED"), date: isoDay, seenDate }),
  z.object({ id, outcome: z.literal("FAILED"), date: optionalDay, seenDate }),
  z.object({ id, outcome: z.literal("ABSENT"), date: optionalDay, seenDate }),
]);

/** « Changer la date »: `id` is the training line, `seenDate` the day the page displayed. */
export const moveRegistrationSchema = z.object({
  id,
  day: isoDay,
  seenDate: seenDate.optional(),
});

/** One line cancelled: `seenResult` and `seenDate`, what the page displayed. */
export const cancelRecordSchema = z.object({ id, reason, seenResult, seenDate });

export const cancelSchema = z.object({ id, reason });

/** One line edited from the matrix: its result and, optionally, its date. */
export const recordUpdateSchema = z.object({
  id,
  result: z.enum(ENTRY_RESULTS, { error: "Choisis un résultat." }),
  date: optionalDay,
  seenResult,
  seenDate,
});

/** The cell of the matrix clicked (person × training). */
export const matrixCellSchema = z.object({ personId: id, referenceId: id });

export const resultsSchema = z.object({
  lines: z
    .array(z.object({ id, seenResult, seenDate }))
    .min(1, "Coche au moins une ligne.")
    .max(200),
  result: z.enum(Object.values(TrainingResult) as [TrainingResult, ...TrainingResult[]]),
  date: optionalDay,
});

export const wishSchema = z.object({
  personId: id,
  referenceId: id,
  priority: z.coerce.number().int().min(0).max(10).default(0),
  comment: text(500),
});

export const referenceSchema = z.object({
  id,
  label: z.string().trim().min(2, "Le libellé est obligatoire.").max(120),
  category: z.enum(
    Object.values(ReferenceCategory) as [ReferenceCategory, ...ReferenceCategory[]],
    {
      error: "Choisis une catégorie.",
    },
  ),
  validityMonths: optionalInt(1, 240, "Validité invalide (1 à 240 mois)."),
  expiresEndOfYear: z.boolean(),
  forbiddenForMinors: z.boolean(),
  managedBy: z
    .array(z.enum(["TOPAZE", "ACTION", "LASER", "FORMAT", "FORMAT_GP", "DIAMANT"]))
    .max(6),
  active: z.boolean(),
  prerequisiteIds: z.array(id).max(10),
  /** What the dialog showed: required, so that no form forgets it. */
  seen: z.object({
    label: z.string(),
    category: z.string(),
    validityMonths: z.number().nullable(),
    expiresEndOfYear: z.boolean(),
    forbiddenForMinors: z.boolean(),
    managedBy: z.array(z.string()),
    active: z.boolean(),
    prerequisiteIds: z.array(z.string()),
  }),
});

/** « Ajouter une formation »: the code is typed in any case. */
export const newReferenceSchema = referenceSchema
  .pick({
    label: true,
    category: true,
    validityMonths: true,
    expiresEndOfYear: true,
    forbiddenForMinors: true,
    prerequisiteIds: true,
  })
  .extend({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_]{2,20}$/, "Code invalide : 2 à 20 majuscules, chiffres ou « _ »."),
  });

/** « Retirer la demande »: `id` is the request. */
export const removeWishSchema = z.object({ id });

export const appointmentSchema = z.object({
  personId: id,
  referenceId: id,
  startDate: isoDay,
  authorizedBy: text(120),
  decisionRef: text(80),
  comment: text(500),
  acceptedWarnings: z.string().max(4000).nullable().optional(),
});

export const endAppointmentSchema = z.object({ id, endDate: isoDay });
