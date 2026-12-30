import { z } from "zod";
import { toParisDay } from "./dates";
import { dossierDraftSchema, parseIsoDay, submissionIssues } from "./dossierSchema";
import { NIVOL_EXAMPLE, normalizeNivol } from "./nivol";
import { isoDay, optionalEmail, optionalPhone } from "./personForms";

/**
 * Zod schemas of the integration forms (candidates, stages, finalisation).
 * Client-safe: the same schema validates on the server and gives the
 * field-by-field French messages.
 */

const id = z.string().min(1).max(40);
const text = (max: number) =>
  z
    .string()
    .max(max, `${String(max)} caractères au maximum.`)
    .optional()
    .nullable()
    .transform((v) => {
      const t = (v ?? "").trim();
      return t === "" ? null : t;
    });
const optionalDay = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ?? "").trim())
  .pipe(z.union([z.literal("").transform(() => null), isoDay]));

export const STAGES = [
  "FIRST_CONTACT",
  "MEETING",
  "CONFIRMED",
  "FILE",
  "GAIA",
  "DONE",
  "ABANDONED",
] as const;
export const ABANDON_REASONS = [
  "NO_RESPONSE",
  "NOT_INTERESTED",
  "UNAVAILABLE",
  "REDIRECTED",
  "OTHER",
] as const;

/** A new candidate: first and last name, and an e-mail or a phone (at least one). */
export const newCandidateSchema = z
  .object({
    firstName: z.string().trim().min(1, "Le prénom est obligatoire.").max(100),
    lastName: z.string().trim().min(1, "Le nom est obligatoire.").max(100),
    email: optionalEmail,
    phone: optionalPhone,
    source: text(100),
    interest: text(200),
    firstContactAt: optionalDay,
    note: text(2000),
    /** « Créer quand même » after the duplicates were shown: their ids, for the audit. */
    confirmDuplicates: z.array(id).max(20).optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.email && !value.phone) {
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "Indique au moins un e-mail ou un téléphone.",
      });
    }
  });
export type NewCandidateInput = z.input<typeof newCandidateSchema>;

/** Re-engagement of a person who left or is inactive: a new candidacy on her page. */
export const reengageSchema = z.object({
  personId: id,
  source: text(100),
  interest: text(200),
  note: text(2000),
});

/** A change of stage. `expectedStage` is the stage the screen showed (concurrency check). */
export const stageChangeSchema = z.object({
  candidacyId: id,
  expectedStage: z.enum(STAGES),
  toStage: z.enum(STAGES, { error: "Étape invalide." }),
  note: text(2000),
  abandonReason: z
    .enum([...ABANDON_REASONS, ""])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v)),
  nextAction: text(200),
  followUpAt: optionalDay,
});
/** `AAAA-MM-JJTHH:MM` (datetime-local), Paris wall clock; empty → null. */
const optionalLocalDateTime = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ?? "").trim())
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v), "Date et heure invalides.")
  .transform((v) => (v === "" ? null : v));

/** Fields of an open candidacy, editable at any stage. */
export const candidacyUpdateSchema = z.object({
  candidacyId: id,
  nextAction: text(200),
  followUpAt: optionalDay,
  meetingAt: optionalLocalDateTime,
  ownerId: z
    .string()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v === "" || v === undefined ? null : v)),
  source: text(100),
  interest: text(200),
  notes: text(4000),
});
/** « Prochaine étape » and « Prochaine relance » of « Aujourd'hui ». */
export const candidacyReminderSchema = z.object({
  candidacyId: id,
  followUpAt: isoDay,
  nextAction: text(200),
  /** The date the screen showed, empty when it showed none (concurrency check). */
  seenFollowUpAt: optionalDay,
  /** The next step it showed, empty when it showed none. */
  seenNextAction: text(200),
  /** The stage it showed. */
  seenStage: z.enum(STAGES),
});
export type CandidacyReminderInput = z.input<typeof candidacyReminderSchema>;

/** What the screen says will be erased when the NIVOL is added (ADR-084): only what is held. */
export const ERASURE_ANNOUNCEMENTS = [
  "NONE",
  "ADDRESS",
  "BIRTH",
  "ADDRESS_AND_BIRTH",
  "CONTACTS",
  "ADDRESS_AND_CONTACTS",
  "BIRTH_AND_CONTACTS",
  "ADDRESS_BIRTH_AND_CONTACTS",
  "UNREADABLE",
  "BIRTH_UNKNOWN",
] as const;
export type ErasureAnnouncement = (typeof ERASURE_ANNOUNCEMENTS)[number];

/** What an erasure takes: the address, the birth, the people to notify. */
export interface ErasedParts {
  address: boolean;
  birth: boolean;
  contacts: boolean;
}

const PARTS = {
  NONE: { address: false, birth: false, contacts: false },
  ADDRESS: { address: true, birth: false, contacts: false },
  BIRTH: { address: false, birth: true, contacts: false },
  ADDRESS_AND_BIRTH: { address: true, birth: true, contacts: false },
  CONTACTS: { address: false, birth: false, contacts: true },
  ADDRESS_AND_CONTACTS: { address: true, birth: false, contacts: true },
  BIRTH_AND_CONTACTS: { address: false, birth: true, contacts: true },
  ADDRESS_BIRTH_AND_CONTACTS: { address: true, birth: true, contacts: true },
} as const satisfies Partial<Record<ErasureAnnouncement, ErasedParts>>;

type Announced = keyof typeof PARTS;

/** Null: something is in doubt, nothing goes. */
export const announcedParts = (announcement: ErasureAnnouncement): ErasedParts | null =>
  announcement in PARTS ? PARTS[announcement as Announced] : null;

export const announcementOf = (parts: ErasedParts): Announced =>
  (Object.keys(PARTS) as Announced[]).find((name) => {
    const { address, birth, contacts } = PARTS[name];
    return address === parts.address && birth === parts.birth && contacts === parts.contacts;
  }) ?? "NONE";

/** Finalisation (GAIA → DONE): NIVOL required, CRF e-mail optional, entry date. */
export const finalizeSchema = z.object({
  candidacyId: id,
  nivol: z.string({ error: "Le NIVOL est obligatoire." }).transform((v, ctx) => {
    const nivol = normalizeNivol(v);
    if (!nivol) {
      ctx.addIssue({
        code: "custom",
        message: v.trim()
          ? `NIVOL invalide : 11 chiffres suivis d'une lettre (ex. ${NIVOL_EXAMPLE}).`
          : "Le NIVOL est obligatoire.",
      });
      return z.NEVER;
    }
    return nivol;
  }),
  crfEmail: optionalEmail.refine(
    (v) => v === null || v.endsWith("@croix-rouge.fr"),
    "L'e-mail Croix-Rouge doit se terminer par @croix-rouge.fr.",
  ),
  entryDate: isoDay,
  /** A form that says nothing announced nothing: refused when something would be erased. */
  announced: z.enum(ERASURE_ANNOUNCEMENTS).default("NONE"),
});

const birthFields = dossierDraftSchema.shape.identity
  .unwrap()
  .pick({ birthDate: true, birthCity: true, birthDepartment: true, birthCountry: true });
const addressFields = dossierDraftSchema.shape.contact
  .unwrap()
  .pick({ street: true, addressComplement: true, postalCode: true, city: true, country: true });

/**
 * « Ressaisir l'adresse et la naissance », after an undone integration: the
 * fields of the candidate's own form, with the same checks. `confirmed`: a date
 * that makes a minor an adult, or the reverse, was confirmed on the screen.
 */
export const reenterSchema = birthFields
  .extend({ personId: id, confirmed: z.boolean().default(false), ...addressFields.shape })
  .transform((v, ctx) => {
    const issues = submissionIssues(
      { identity: birthFields.parse(v), contact: addressFields.parse(v) },
      { day: toParisDay(), attachmentKinds: [] },
    ).filter(
      ({ section, field }) =>
        (section === "identity" && field in birthFields.shape) ||
        (section === "contact" && field in addressFields.shape),
    );
    for (const { field, message } of issues) {
      ctx.addIssue({ code: "custom", path: [field], message });
    }
    const birthDate = parseIsoDay(v.birthDate);
    if (issues.length > 0 || !birthDate) return z.NEVER;
    const given = (value: string | undefined) => (value ?? "").trim();
    return {
      personId: v.personId,
      confirmed: v.confirmed,
      street: given(v.street),
      addressComplement: given(v.addressComplement) || null,
      postalCode: given(v.postalCode),
      city: given(v.city),
      country: given(v.country),
      birthDate,
      birthCity: given(v.birthCity),
      birthDepartment: given(v.birthDepartment) || null,
      birthCountry: given(v.birthCountry),
    };
  });
export type ReenterInput = z.input<typeof reenterSchema>;
