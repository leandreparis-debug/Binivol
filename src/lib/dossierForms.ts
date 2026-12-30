import { z } from "zod";
import { dossierDraftSchema } from "./dossierSchema";

/**
 * Inputs of the dossier actions (public `/dossier` and on-site mode), and the
 * fixed choices of the form. Client-safe.
 */

/**
 * « Activités souhaitées » of the Fiche de renseignements (four lines). A label
 * renamed here is also mapped in `activitiesToday`.
 */
export const ACTIVITY_OPTIONS = ["Secours", "Urgence", "Formation", "Autre"] as const;

/** Driving licence categories, the common one first (no copy, no number). */
export const LICENSE_OPTIONS = ["B", "BE", "AM", "A1", "A2", "A", "C1", "C", "D1", "D"] as const;

export const GUARDIAN_QUALITIES = [
  "Mère",
  "Père",
  "Tuteur ou tutrice",
  "Autre représentant légal",
] as const;

/**
 * Pieces a candidate may attach. No copy of a diploma (ADR-049): Pegass is the
 * reference for diplomas, and a copy would be personal data kept for nothing.
 * No membership form either (ADR-098).
 */
export const DOSSIER_ATTACHMENT_KINDS = ["PARENTAL_AUTH"] as const;

/** Document kinds refused for any new file (the value stays in the enum for old rows). */
export const RETIRED_DOCUMENT_KINDS = ["DIPLOMA_COPY", "B3_ATTESTATION", "ADHESION"] as const;

/**
 * A file whose name says that it is a B3: refused under any kind (ADR-092). Its content is not
 * read. « Bulletin (3) » or « Permis B (3) » is only a third download.
 */
export function looksLikeB3(fileName: string): boolean {
  const name = fileName
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
  return /\bb3\b|\bbulletin n(o|umero)? ?3\b|casier ?judiciaire/.test(name);
}
export const B3_FILE_REFUSED =
  "Le B3 ne se dépose pas dans Binivole. Coche seulement « B3 vu » sur la fiche, onglet « Aperçu ». Si ce fichier n'est pas un B3, renomme-le.";

/** With the kind an older draft may still hold: shown, to be removed. */
export type DossierAttachmentKind = (typeof DOSSIER_ATTACHMENT_KINDS)[number] | "ADHESION";

const id = z.string().min(1).max(40);

/**
 * On-site actions name the person; public actions take it from the cookie.
 * Both name the dossier shown: a write never lands in another one.
 */
const scope = { personId: id.optional(), submissionId: id };

export const saveDossierInput = z.object({ ...scope, data: dossierDraftSchema });
export const removeAttachmentInput = z.object({ ...scope, attachmentId: id });

const attachmentFields = z.object({
  ...scope,
  kind: z.enum(DOSSIER_ATTACHMENT_KINDS, { error: "Type de pièce invalide." }),
  file: z.instanceof(File, { error: "Choisis un fichier." }),
});

/** The attachment form (FormData) parsed into typed values. */
export const attachmentFormInput = z.instanceof(FormData).transform((form, ctx) => {
  const personId = form.get("personId");
  const parsed = attachmentFields.safeParse({
    personId: typeof personId === "string" && personId !== "" ? personId : undefined,
    submissionId: form.get("submissionId"),
    kind: form.get("kind"),
    file: form.get("file"),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
    return z.NEVER;
  }
  return parsed.data;
});
