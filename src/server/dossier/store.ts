import type { DocumentKind, SubmissionStatus } from "@/generated/prisma/enums";
import { formatDate, toParisDay } from "@/lib/dates";
import {
  DOSSIER_SCHEMA_VERSION,
  migrateDossierData,
  modernizeDraft,
  normalizeSubmission,
  parseIsoDay,
  submissionIssues,
  type DossierDraft,
  type DossierIssue,
} from "@/lib/dossierSchema";
import { looksLikeB3 } from "@/lib/dossierForms";
import { formatPhone } from "@/lib/phone";
import { withAudit, type Actor as AuditActor, type AuditRecorder } from "../audit";
import { automationSettings, erasureSwitch } from "../automationSettings";
import type { DbOrTx, Tx } from "../db";
import { checkDocumentFile, cleanFileName, sha256Hex } from "../documentFile";
import {
  ADDRESS_FIELDS,
  BIRTH_FIELDS,
  correctsBirth,
  isMinorsBirth,
  isEmpty,
  readDossierBirth,
  type AddressAndBirth,
} from "../erasure";
import { DomainError } from "../errors";
import { lockArrival } from "../locks";
import { authorize, can } from "../policy/can";
import { loadPersonFactsMany } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { newStorageKey, StorageUnavailableError, type StorageService } from "../storage";
import {
  activitiesToday,
  buildComparison,
  EMERGENCY_KEYS,
  LIST_KEYS,
  PERSON_KEYS,
  SENSITIVE_KEYS,
  type ComparisonRow,
  type CurrentValues,
  type ReportKey,
} from "./compare";

/**
 * **The dossier's sensitive store** — with `src/server/sensitive.ts`, the only
 * module allowed to touch `dossier_submissions`, `dossier_attachments`, and
 * the sensitive tables it fills from a dossier (`person_sensitive`,
 * `emergency_contacts`, `documents`). The architecture test enforces it.
 *
 * - The candidate reads and writes **her own draft only**, through the
 *   dossier session (no access log: nobody else consults it).
 * - A responsible reads a submitted dossier through `readDossierForReview`,
 *   which checks `dossier.manage` and writes an access log (SENSITIVE_VIEW,
 *   context « dossier »).
 * - Every write is audited; `data`, file names, keys and hashes are masked.
 */

export const CANDIDATE_ACTOR: AuditActor = { userId: null, label: "Candidat (dossier en ligne)" };

export interface DraftAttachment {
  id: string;
  kind: DocumentKind;
  fileName: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface DraftView {
  submissionId: string;
  status: SubmissionStatus;
  data: DossierDraft;
  warnings: string[];
  updatedAt: Date;
  submittedAt: Date | null;
  attachments: DraftAttachment[];
}

const attachmentSelect = {
  id: true,
  kind: true,
  fileName: true,
  sizeBytes: true,
  createdAt: true,
} as const;

/** The current draft of a person (latest DRAFT), migrated to the current shape, or null. */
export async function loadDraft(db: DbOrTx, personId: string): Promise<DraftView | null> {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: "DRAFT" },
    orderBy: { updatedAt: "desc" },
    include: {
      attachments: {
        where: { archivedAt: null },
        orderBy: { createdAt: "asc" },
        select: attachmentSelect,
      },
    },
  });
  if (!row) return null;
  const { data, warnings } = migrateDossierData(row.data, row.schemaVersion);
  return {
    submissionId: row.id,
    status: row.status,
    data: modernizeDraft(data),
    warnings,
    updatedAt: row.updatedAt,
    submittedAt: row.submittedAt,
    attachments: row.attachments,
  };
}

/**
 * The draft of the person, created when missing, and attached to `linkId`
 * (a new link takes over the draft typed through the previous one).
 */
export async function ensureDraft(
  tx: Tx,
  personId: string,
  linkId: string,
  prefill: DossierDraft,
  actor: AuditActor,
): Promise<string> {
  // A dossier sent but not signed yet follows the new link too (to sign it).
  const existing = await tx.dossierSubmission.findFirst({
    where: { personId, status: { in: ["DRAFT", "SUBMITTED"] } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, linkId: true },
  });
  if (existing) {
    if (existing.linkId !== linkId) {
      await tx.dossierSubmission.update({ where: { id: existing.id }, data: { linkId } });
    }
    return existing.id;
  }
  const created = await tx.dossierSubmission.create({
    data: {
      personId,
      linkId,
      status: "DRAFT",
      data: prefill,
      schemaVersion: DOSSIER_SCHEMA_VERSION,
      createdById: actor.userId,
      updatedById: actor.userId,
    },
  });
  return created.id;
}

/** The person's current dossier, whatever its state: the last one started. */
export async function latestDossierId(db: DbOrTx, personId: string): Promise<string | null> {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: { not: "VOID" } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** The dossier sent and waiting for its signatures, for a person (null otherwise). */
export async function submissionToSign(
  db: DbOrTx,
  personId: string,
): Promise<{ submissionId: string; linkId: string | null } | null> {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: "SUBMITTED" },
    orderBy: { submittedAt: "desc" },
    select: { id: true, linkId: true },
  });
  return row ? { submissionId: row.id, linkId: row.linkId } : null;
}

/**
 * Locks a dossier before it is read, then written: an erasure (ADR-084) that
 * commits in between would otherwise see its values written back.
 */
const lockDossier = (tx: Tx, submissionId: string) =>
  tx.$queryRaw`SELECT id FROM dossier_submissions WHERE id = ${submissionId} FOR UPDATE`;

/** Does a link of the person still open her dossier? */
async function hasWorkingLink(db: DbOrTx, personId: string, now: Date): Promise<boolean> {
  const links = await db.dossierLink.count({
    where: { personId, revokedAt: null, usedAt: null, expiresAt: { gt: now } },
  });
  return links > 0;
}

/**
 * Saves a draft (last write wins, two tabs never crash). Refused once submitted.
 * While addresses and births are erased (ADR-084), refused too once no link
 * works any more: an erasure may just have emptied this draft, and what the
 * screen sends would write everything back.
 */
export async function saveDraft(
  db: DbOrTx,
  submissionId: string,
  data: DossierDraft,
  actor: AuditActor = CANDIDATE_ACTOR,
): Promise<Date> {
  return withAudit(db, actor, async (tx, audit) => {
    await lockDossier(tx, submissionId);
    const before = await tx.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    if (before.status !== "DRAFT") {
      throw new DomainError("DOSSIER_SENT", "Ce dossier a déjà été envoyé.");
    }
    if (
      (await automationSettings(tx)).sensitiveErasure === "ON" &&
      !(await hasWorkingLink(tx, before.personId, new Date()))
    ) {
      throw new DomainError(
        "DOSSIER_SESSION_EXPIRED",
        // On site, the unit is the one typing.
        actor.userId
          ? "Ce dossier n'est plus ouvert. Rouvre-le sur place."
          : "Ce lien n'est plus valable. Contacte l'unité locale.",
      );
    }
    const after = await tx.dossierSubmission.update({
      where: { id: submissionId },
      data: { data, schemaVersion: DOSSIER_SCHEMA_VERSION, updatedById: actor.userId },
    });
    audit.updated("DossierSubmission", submissionId, before, after);
    return after.updatedAt;
  });
}

export const ATTACHMENT_KINDS = ["PARENTAL_AUTH", "ADHESION"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * Adds a file to a draft: checked by signature and size, stored under a random
 * key, then recorded. Storage down or not configured: clear message, the draft
 * is kept.
 */
export async function addAttachment(
  db: DbOrTx,
  storage: StorageService,
  input: { submissionId: string; kind: AttachmentKind; fileName: string; bytes: Uint8Array },
  actor: AuditActor = CANDIDATE_ACTOR,
): Promise<DraftAttachment> {
  const draft = await db.dossierSubmission.findUnique({
    where: { id: input.submissionId },
    select: { status: true },
  });
  if (draft?.status !== "DRAFT")
    throw new DomainError("DOSSIER_SENT", "Ce dossier a déjà été envoyé.");
  // Even called without the form: only the kinds still accepted (no diploma copy, ADR-049).
  if (!(ATTACHMENT_KINDS as readonly string[]).includes(input.kind)) {
    throw new DomainError("INVALID_DATA", "Ce type de pièce n'est plus accepté.");
  }
  if (looksLikeB3(input.fileName))
    throw new DomainError(
      "INVALID_DATA",
      "On ne garde jamais de casier judiciaire. Si ce fichier n'en est pas un, renomme-le.",
    );
  const type = checkDocumentFile(input.bytes);
  const key = newStorageKey(type.extension, "dossiers");
  const body = Buffer.from(input.bytes);
  try {
    await storage.put(key, body, type.mimeType);
  } catch (error) {
    throw new DomainError(
      "STORAGE_UNAVAILABLE",
      error instanceof StorageUnavailableError
        ? "L'envoi des pièces jointes n'est pas disponible pour le moment. Ton dossier est enregistré : tu pourras ajouter la pièce plus tard."
        : "L'envoi des pièces jointes n'est pas disponible pour le moment. Ton dossier est enregistré.",
      { cause: error },
    );
  }
  try {
    return await withAudit(db, actor, async (tx, audit) => {
      const row = await tx.dossierAttachment.create({
        data: {
          submissionId: input.submissionId,
          kind: input.kind,
          storageKey: key,
          fileName: cleanFileName(input.fileName, type),
          mimeType: type.mimeType,
          sizeBytes: body.length,
          sha256: sha256Hex(body),
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
      audit.created("DossierAttachment", row.id, row);
      return {
        id: row.id,
        kind: row.kind,
        fileName: row.fileName,
        sizeBytes: row.sizeBytes,
        createdAt: row.createdAt,
      };
    });
  } catch (error) {
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
}

/** Removes a file from a draft (archived; the stored file stays until the purge). */
export async function removeAttachment(
  db: DbOrTx,
  input: { submissionId: string; attachmentId: string },
  actor: AuditActor = CANDIDATE_ACTOR,
): Promise<void> {
  await withAudit(db, actor, async (tx, audit) => {
    const { count } = await tx.dossierAttachment.updateMany({
      where: {
        id: input.attachmentId,
        submissionId: input.submissionId,
        archivedAt: null,
        submission: { status: "DRAFT" },
      },
      data: { archivedAt: new Date(), updatedById: actor.userId },
    });
    if (count === 0) throw new DomainError("INVALID_DATA", "Pièce introuvable.");
    audit.archived("DossierAttachment", input.attachmentId);
  });
}

export type SubmitOutcome = { ok: true; submittedAt: Date } | { ok: false; issues: DossierIssue[] };

/**
 * Submits a draft: old activity labels renamed, complete rules (minors on the
 * submission day, in Paris), normalised data stored with its `schemaVersion`,
 * attachments turned into documents of the person. All in one transaction;
 * nothing written when the dossier is incomplete.
 */
export async function submitDraft(
  db: DbOrTx,
  input: { submissionId: string; now: Date; structure: string },
  actor: AuditActor = CANDIDATE_ACTOR,
): Promise<SubmitOutcome> {
  return withAudit(db, actor, async (tx, audit) => {
    const { personId } = await tx.dossierSubmission.findUniqueOrThrow({
      where: { id: input.submissionId },
      select: { personId: true },
    });
    await lockArrival(tx, personId);
    await lockDossier(tx, input.submissionId);
    const before = await tx.dossierSubmission.findUniqueOrThrow({
      where: { id: input.submissionId },
      include: { attachments: { where: { archivedAt: null } } },
    });
    if (before.status !== "DRAFT") {
      throw new DomainError("DOSSIER_SENT", "Ce dossier a déjà été envoyé.");
    }
    // Whatever the stored version: after a rollback, an old label can come back.
    const data = modernizeDraft(migrateDossierData(before.data, before.schemaVersion).data);
    // One instant for both: sent at midnight, the age is the one of the recorded day.
    const submittedAt = input.now;
    const day = toParisDay(submittedAt);
    const issues = submissionIssues(data, {
      day,
      attachmentKinds: before.attachments.map((a) => a.kind),
    });
    if (issues.length > 0) return { ok: false as const, issues };

    const normalized = { ...normalizeSubmission(data, day), structure: input.structure };
    const after = await tx.dossierSubmission.update({
      where: { id: before.id },
      data: {
        status: "SUBMITTED",
        data: normalized,
        schemaVersion: DOSSIER_SCHEMA_VERSION,
        submittedAt,
        updatedById: actor.userId,
      },
    });
    const { attachments, ...beforeRow } = before;
    audit.updated("DossierSubmission", before.id, beforeRow, after);
    for (const attachment of attachments) {
      const document = await tx.document.create({
        data: {
          personId: before.personId,
          kind: attachment.kind,
          copy: "UL",
          storageKey: attachment.storageKey,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          sha256: attachment.sha256,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
      audit.created("Document", document.id, document);
      await tx.dossierAttachment.update({
        where: { id: attachment.id },
        data: { documentId: document.id },
      });
    }
    // The link stays open, for the signature screens only: it is marked used
    // once every required signer has signed (signing.ts, ADR-044).
    return { ok: true as const, submittedAt };
  });
}

/**
 * « Classer ce dossier »: a dossier sent and never signed becomes VOID. Its
 * answers are not touched. Refused as soon as one signature exists. The caller
 * (`setDossierAside`) authorised it and holds the locks of the arrival.
 */
export async function voidSentDossier(
  tx: Tx,
  audit: AuditRecorder,
  actorId: string,
  personId: string,
  submissionId: string,
): Promise<void> {
  await lockDossier(tx, submissionId);
  const before = await tx.dossierSubmission.findFirst({
    where: { id: submissionId, personId, status: "SUBMITTED", signatures: { none: {} } },
  });
  if (!before) {
    throw new DomainError(
      "SIGNATURE_STATE",
      "Ce dossier est déjà signé ou classé. Recharge la page.",
    );
  }
  const after = await tx.dossierSubmission.update({
    where: { id: submissionId },
    data: { status: "VOID", updatedById: actorId },
  });
  audit.updated("DossierSubmission", submissionId, before, after);
}

export interface DossierStatus {
  state: "none" | "draft" | "submitted";
  updatedAt: Date | null;
  submittedAt: Date | null;
  submissionId: string | null;
}

/** State of the person's dossier, without its content (Intégration tab). */
export async function dossierStatus(db: DbOrTx, personId: string): Promise<DossierStatus> {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: { in: ["DRAFT", "SUBMITTED", "SIGNED", "COMPLETE"] } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, status: true, updatedAt: true, submittedAt: true },
  });
  if (!row) return { state: "none", updatedAt: null, submittedAt: null, submissionId: null };
  return {
    state: row.status === "DRAFT" ? "draft" : "submitted",
    updatedAt: row.updatedAt,
    submittedAt: row.submittedAt,
    submissionId: row.id,
  };
}

// ---------------------------------------------------------------------------
// Review and report (responsible side)
// ---------------------------------------------------------------------------

export interface DossierReview {
  submissionId: string;
  submittedAt: Date | null;
  rows: ComparisonRow[];
  /** Why some rows are only shown (ADR-084). Null: none is. */
  leftOut: string | null;
  attachments: { kind: DocumentKind; fileName: string; documentId: string | null }[];
}

const dayText = (d: Date | null) => (d ? formatDate(d) : null);

async function currentValues(db: DbOrTx, personId: string): Promise<CurrentValues> {
  const [person, sensitive, contact, skills, languages, licenses, diplomas, activities] =
    await Promise.all([
      db.person.findUniqueOrThrow({ where: { id: personId } }),
      db.personSensitive.findUnique({ where: { personId } }),
      db.emergencyContact.findFirst({ where: { personId }, orderBy: { position: "asc" } }),
      db.personSkill.findMany({ where: { personId, archivedAt: null }, select: { label: true } }),
      db.personLanguage.findMany({
        where: { personId, archivedAt: null },
        select: { label: true },
      }),
      db.personLicense.findMany({
        where: { personId, archivedAt: null },
        select: { category: true },
      }),
      db.personDeclaredDiploma.findMany({ where: { personId }, select: { label: true } }),
      db.personWishedActivity.findMany({ where: { personId }, select: { label: true } }),
    ]);
  const civ = (c: string | null | undefined) => (c === "MME" ? "Mme" : c === "M" ? "M." : null);
  const phone = (p: string | null | undefined) => (p ? formatPhone(p) : null);
  return {
    person: {
      civility: civ(person.civility),
      lastName: person.lastName,
      birthName: person.birthName,
      usageName: person.usageName,
      firstName: person.firstName,
      email: person.email,
      phone: phone(person.phone),
      proEmail: person.proEmail,
      proPhone: phone(person.proPhone),
      profession: person.profession,
      sector: person.sector,
      company: person.company,
    },
    sensitive: {
      birthDate: dayText(sensitive?.birthDate ?? null),
      birthCity: sensitive?.birthCity ?? null,
      birthDepartment: sensitive?.birthDepartment ?? null,
      birthCountry: sensitive?.birthCountry ?? null,
      street: sensitive?.street ?? null,
      addressComplement: sensitive?.addressComplement ?? null,
      postalCode: sensitive?.postalCode ?? null,
      city: sensitive?.city ?? null,
      country: sensitive?.country ?? null,
    },
    emergency: {
      "emergency.civility": civ(contact?.civility),
      "emergency.lastName": contact?.lastName ?? null,
      "emergency.firstName": contact?.firstName ?? null,
      "emergency.relationship": contact?.relationship ?? null,
      "emergency.street": contact?.street ?? null,
      "emergency.postalCode": contact?.postalCode ?? null,
      "emergency.city": contact?.city ?? null,
      "emergency.country": contact?.country ?? null,
      "emergency.phone1": phone(contact?.phone1),
      "emergency.phone2": phone(contact?.phone2),
      "emergency.email": contact?.email ?? null,
    },
    lists: {
      skills: skills.map((s) => s.label),
      languages: languages.map((l) => l.label),
      licenses: licenses.map((l) => l.category),
      diplomas: diplomas.map((d) => d.label),
      activities: activities.map((a) => a.label),
    },
  };
}

/** The latest submitted dossier of a person (SUBMITTED or SIGNED), migrated, or null. */
async function latestSubmitted(db: DbOrTx, personId: string) {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: { in: ["SUBMITTED", "SIGNED", "COMPLETE"] } },
    orderBy: { submittedAt: "desc" },
    include: { attachments: { where: { archivedAt: null } } },
  });
  if (!row) return null;
  return { row, data: migrateDossierData(row.data, row.schemaVersion).data };
}

/**
 * The review of the submitted dossier (`dossier.manage`): the comparison table
 * with the person's page. Journaled (SENSITIVE_VIEW, context « dossier »).
 *
 * @throws {ForbiddenError}
 */
export async function readDossierForReview(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  now: Date = new Date(),
): Promise<DossierReview | null> {
  authorize(actor, "dossier.manage", { person: facts });
  const found = await latestSubmitted(db, personId);
  if (!found) return null;
  const current = await currentValues(db, personId);
  const declared = found.data.crf?.nivol;
  let nivolHolder: string | null = null;
  if (declared) {
    const holder = await db.person.findUnique({
      where: { nivol: declared },
      select: { id: true, ref: true, firstName: true, lastName: true },
    });
    if (holder && holder.id !== personId) {
      const [holderFacts] = [...(await loadPersonFactsMany(db, [holder.id])).values()];
      nivolHolder =
        holderFacts && can(actor, "person.directory.read", { person: holderFacts }).allowed
          ? `${holder.firstName} ${holder.lastName} (${holder.ref})`
          : "une autre fiche";
    }
  }
  const { nivol } = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  // Only what is offered: `applyDossier` decides again under its locks.
  const closed = closedToReport({
    hasNivol: nivol !== null,
    erasureOn: (await automationSettings(db)).sensitiveErasure === "ON",
    page: await db.personSensitive.findUnique({ where: { personId } }),
    birth: isoToDay(found.data.identity?.birthDate),
    withDate: true,
    day: toParisDay(now),
  });
  await db.accessLog.create({
    data: { userId: actor.userId, personId, scope: "SENSITIVE_VIEW", context: "dossier" },
  });
  const rows = buildComparison(found.data, current, { nivolHolder, closed: closed.keys });
  return {
    submissionId: found.row.id,
    submittedAt: found.row.submittedAt,
    rows,
    leftOut: rows.some((r) => r.differs && closed.keys.some((k) => k === r.key))
      ? closed.why
      : null,
    attachments: found.row.attachments.map((a) => ({
      kind: a.kind,
      fileName: a.fileName,
      documentId: a.documentId,
    })),
  };
}

function isoToDay(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y = 0, m = 1, d = 1] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/**
 * What « Reporter dans la fiche » no longer writes (ADR-084): nothing without a
 * NIVOL, nor while the setting is OFF and nothing was erased.
 */
function closedToReport(facts: {
  hasNivol: boolean;
  erasureOn: boolean;
  page: {
    birthDate: Date | null;
    addressErasedAt: Date | null;
    birthErasedAt: Date | null;
    contactsErasedAt: Date | null;
  } | null;
  /** The birth date of the dossier. */
  birth: Date | null;
  /** That date is reported too: it may correct the page. */
  withDate: boolean;
  day: Date;
}): { keys: readonly ReportKey[]; why: string } {
  const { hasNivol, erasureOn, page, birth, withDate, day } = facts;
  const erased = page?.addressErasedAt ?? page?.birthErasedAt ?? page?.contactsErasedAt;
  if (!hasNivol || !(erasureOn || erased)) return { keys: [], why: "" };
  const minor = isMinorsBirth(birth, day);
  const corrected = erasureOn && withDate && correctsBirth(page?.birthDate, birth, day);
  const birthStays = minor || corrected;
  // One birth still held that says minor, unless this very report corrects it.
  const contactsStay = minor || (!corrected && isMinorsBirth(page?.birthDate, day));
  const names = [
    "L'adresse",
    ...(birthStays ? [] : ["la naissance"]),
    ...(contactsStay ? [] : ["la personne à prévenir"]),
  ];
  const last = names.length > 1 ? ` et ${names.pop() ?? ""} ne se reportent` : " ne se reporte";
  return {
    keys: [
      ...ADDRESS_FIELDS,
      ...(birthStays ? [] : BIRTH_FIELDS),
      ...(contactsStay ? [] : EMERGENCY_KEYS),
    ],
    why: `${names.join(", ")}${last} plus : le NIVOL est ajouté.`,
  };
}

/**
 * Writes the chosen fields of the submitted dossier into the person's page,
 * in **one audited transaction**: identity and contact (`persons`), birth and
 * address (`person_sensitive`), the first person to notify, and the lists
 * (new items added, a missing level completed, nothing removed). The declared
 * NIVOL and CRF e-mail are never written (step 9). The caller authorised
 * `dossier.manage`.
 *
 * Once the NIVOL is added, with the erasure ON or something already erased
 * (ADR-084, ADR-093), the address, the birth and the person to notify are left
 * out and `leftOut` says so. Only a minor's birth and contact are still written, or with the erasure ON a date that corrects a
 * doubtful birth or a minor's. Locks in the common order (`locks.ts`),
 * then the person, as an erasure does.
 */
export async function applyDossier(
  db: DbOrTx,
  actor: Actor,
  input: { personId: string; submissionId: string; keys: readonly ReportKey[] },
  now: Date = new Date(),
): Promise<{ written: number; leftOut: string | null }> {
  const keys = new Set(input.keys);
  return withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    await lockArrival(tx, input.personId);
    const { on: erasureOn } = await erasureSwitch(tx);
    const [person] = await tx.$queryRaw<{ nivol: string | null }[]>`
      SELECT nivol FROM persons WHERE id = ${input.personId} FOR UPDATE`;
    const submission = await tx.dossierSubmission.findFirst({
      where: {
        id: input.submissionId,
        personId: input.personId,
        status: { in: ["SUBMITTED", "SIGNED", "COMPLETE"] },
      },
    });
    if (!submission)
      throw new DomainError("INVALID_DATA", "Dossier introuvable ou pas encore envoyé.");
    const data = migrateDossierData(submission.data, submission.schemaVersion).data;
    const id = data.identity ?? {};
    const c = data.contact ?? {};
    const e = data.emergency ?? {};
    const p = data.profile ?? {};
    let written = 0;

    const page = await tx.personSensitive.findUnique({ where: { personId: input.personId } });
    let leftOut: string | null = null;
    const closed = closedToReport({
      hasNivol: Boolean(person?.nivol),
      erasureOn,
      page,
      birth: isoToDay(id.birthDate),
      withDate: keys.has("birthDate"),
      day: toParisDay(now),
    });
    for (const key of closed.keys) if (keys.delete(key)) leftOut = closed.why;

    // persons
    const personValues: Record<string, unknown> = {
      civility: id.civility ?? null,
      lastName: id.lastName,
      birthName: id.birthName ?? null,
      usageName: id.usageName ?? null,
      firstName: id.firstName,
      email: c.email ?? null,
      phone: c.phone ?? null,
      proEmail: c.proEmail ?? null,
      proPhone: c.proPhone ?? null,
      profession: p.profession ?? null,
      sector: p.sector ?? null,
      company: p.company ?? null,
    };
    const personData = Object.fromEntries(
      PERSON_KEYS.filter(
        (k) => keys.has(k) && personValues[k] !== undefined && personValues[k] !== null,
      ).map((k) => [k, personValues[k]]),
    );
    if (Object.keys(personData).length > 0) {
      const before = await tx.person.findUniqueOrThrow({ where: { id: input.personId } });
      const after = await tx.person.update({
        where: { id: input.personId },
        data: { ...personData, updatedById: actor.userId },
      });
      written += audit.updated("Person", input.personId, before, after);
    }

    // person_sensitive
    const sensitiveValues: Record<string, unknown> = {
      birthDate: isoToDay(id.birthDate),
      birthCity: id.birthCity ?? null,
      birthDepartment: id.birthDepartment ?? null,
      birthCountry: id.birthCountry ?? null,
      street: c.street ?? null,
      addressComplement: c.addressComplement ?? null,
      postalCode: c.postalCode ?? null,
      city: c.city ?? null,
      country: c.country ?? null,
    };
    const sensitiveData = Object.fromEntries(
      SENSITIVE_KEYS.filter((k) => keys.has(k) && sensitiveValues[k] !== null).map((k) => [
        k,
        sensitiveValues[k],
      ]),
    );
    if (Object.keys(sensitiveData).length > 0) {
      // What is there again is no longer said erased.
      const has = (fields: readonly string[]) => fields.some((f) => f in sensitiveData);
      const back = {
        ...(page?.addressErasedAt && has(ADDRESS_FIELDS) ? { addressErasedAt: null } : {}),
        ...(page?.birthErasedAt && has(BIRTH_FIELDS) ? { birthErasedAt: null } : {}),
      };
      if (page) {
        const after = await tx.personSensitive.update({
          where: { id: page.id },
          data: { ...sensitiveData, ...back, updatedById: actor.userId },
        });
        written += audit.updated("PersonSensitive", page.id, page, after);
        written -= Object.keys(back).length;
      } else {
        const created = await tx.personSensitive.create({
          data: {
            personId: input.personId,
            ...sensitiveData,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
        audit.created("PersonSensitive", created.id, created);
        written += Object.keys(sensitiveData).length;
      }
    }

    // emergency_contacts (the first one)
    const emergencyValues: Record<string, unknown> = {
      civility: e.civility ?? null,
      lastName: e.lastName,
      firstName: e.firstName ?? null,
      relationship: e.relationship ?? null,
      street: e.address ?? null,
      postalCode: e.postalCode ?? null,
      city: e.city ?? null,
      country: e.country ?? null,
      phone1: e.phone1 ?? null,
      phone2: e.phone2 ?? null,
      email: e.email ?? null,
    };
    const emergencyData = Object.fromEntries(
      EMERGENCY_KEYS.filter((k) => keys.has(k))
        .map((k) => k.slice("emergency.".length))
        .filter((f) => emergencyValues[f] !== undefined && emergencyValues[f] !== null)
        .map((f) => [f, emergencyValues[f]]),
    );
    if (Object.keys(emergencyData).length > 0) {
      const before = await tx.emergencyContact.findFirst({
        where: { personId: input.personId },
        orderBy: { position: "asc" },
      });
      if (before) {
        const after = await tx.emergencyContact.update({
          where: { id: before.id },
          data: { ...emergencyData, updatedById: actor.userId },
        });
        written += audit.updated("EmergencyContact", before.id, before, after);
      } else {
        const created = await tx.emergencyContact.create({
          data: {
            personId: input.personId,
            position: 0,
            lastName: e.lastName ?? "",
            ...emergencyData,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
        audit.created("EmergencyContact", created.id, created);
        written += Object.keys(emergencyData).length;
      }
      // Somebody is there again: no longer said erased.
      if (page?.contactsErasedAt) {
        await tx.personSensitive.update({
          where: { id: page.id },
          data: { contactsErasedAt: null, updatedById: actor.userId },
        });
        audit.updated("PersonSensitive", page.id, page, { contactsErasedAt: null });
      }
    }

    // lists: add the dossier's items that the page does not have yet
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const who = { createdById: actor.userId, updatedById: actor.userId };
    if (keys.has("skills")) {
      const existing = await tx.personSkill.findMany({
        where: { personId: input.personId, archivedAt: null },
      });
      for (const s of p.skills ?? []) {
        const known = existing.filter((x) => same(x.label, s.label));
        const [undeclared] = known;
        // A level is completed, never replaced.
        if (s.level && undeclared && known.every((x) => !x.levelDeclared)) {
          const after = await tx.personSkill.update({
            where: { id: undeclared.id },
            data: { level: s.level, levelDeclared: true, updatedById: actor.userId },
          });
          audit.updated("PersonSkill", undeclared.id, undeclared, after);
          existing.push(after);
          written += 1;
        }
        if (known.length > 0) continue;
        const row = await tx.personSkill.create({
          data: {
            personId: input.personId,
            label: s.label,
            // The column is compulsory: a default is stored, marked as not declared.
            level: s.level ?? "BEGINNER",
            levelDeclared: s.level !== undefined,
            ...who,
          },
        });
        existing.push(row);
        audit.created("PersonSkill", row.id, row);
        written += 1;
      }
    }
    if (keys.has("languages")) {
      const existing = await tx.personLanguage.findMany({
        where: { personId: input.personId, archivedAt: null },
      });
      for (const l of p.languages ?? []) {
        const known = existing.filter((x) => same(x.label, l.label));
        const [undeclared] = known;
        // A level is completed, never replaced.
        if (l.level && undeclared && known.every((x) => !x.levelDeclared)) {
          const after = await tx.personLanguage.update({
            where: { id: undeclared.id },
            data: { level: l.level, levelDeclared: true, updatedById: actor.userId },
          });
          audit.updated("PersonLanguage", undeclared.id, undeclared, after);
          existing.push(after);
          written += 1;
        }
        if (known.length > 0) continue;
        const row = await tx.personLanguage.create({
          data: {
            personId: input.personId,
            label: l.label,
            level: l.level ?? "NOTIONS",
            levelDeclared: l.level !== undefined,
            ...who,
          },
        });
        existing.push(row);
        audit.created("PersonLanguage", row.id, row);
        written += 1;
      }
    }
    if (keys.has("licenses")) {
      for (const category of p.licenses ?? []) {
        const existing = await tx.personLicense.findUnique({
          where: { personId_category: { personId: input.personId, category } },
        });
        if (existing?.archivedAt === null) continue;
        if (existing) {
          const after = await tx.personLicense.update({
            where: { id: existing.id },
            data: { archivedAt: null, updatedById: actor.userId },
          });
          audit.updated("PersonLicense", existing.id, existing, after);
        } else {
          const row = await tx.personLicense.create({
            data: { personId: input.personId, category, ...who },
          });
          audit.created("PersonLicense", row.id, row);
        }
        written += 1;
      }
    }
    if (keys.has("diplomas")) {
      const existing = await tx.personDeclaredDiploma.findMany({
        where: { personId: input.personId },
      });
      for (const d of p.diplomas ?? []) {
        // Same catalogue code, or same text: already on the person.
        const known = existing.some(
          (x) => (d.code !== undefined && x.code === d.code) || same(x.label, d.label),
        );
        if (known) continue;
        const row = await tx.personDeclaredDiploma.create({
          data: {
            personId: input.personId,
            label: d.label,
            code: d.code ?? null,
            year: d.year ? Number(d.year) : null,
            issuer: d.issuer ?? null,
            ...who,
          },
        });
        audit.created("PersonDeclaredDiploma", row.id, row);
        written += 1;
      }
    }
    if (keys.has("activities")) {
      const existing = await tx.personWishedActivity.findMany({
        where: { personId: input.personId },
      });
      for (const label of data.crf?.activities ?? []) {
        const [today = label] = activitiesToday([label]);
        if (activitiesToday(existing.map((x) => x.label)).some((x) => same(x, today))) continue;
        const row = await tx.personWishedActivity.create({
          data: { personId: input.personId, label, ...who },
        });
        existing.push(row);
        audit.created("PersonWishedActivity", row.id, row);
        written += 1;
      }
    }
    audit.log({
      action: "UPDATE",
      entity: "DossierSubmission",
      entityId: submission.id,
      field: "reportedToPage",
      newValue: { fields: [...keys].sort() },
    });
    return { written, leftOut };
  });
}

export { LIST_KEYS };

/**
 * Ids, among `personIds`, of the people who signed a dossier (reminder
 * « dossier non signé », step 12). Dates only, nothing of the dossier.
 */
export async function signedDossierPersonIds(
  db: DbOrTx,
  personIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const rows = await db.dossierSubmission.findMany({
    where: { personId: { in: [...personIds] }, signedAt: { not: null } },
    select: { personId: true },
  });
  return new Set(rows.map((r) => r.personId));
}

/**
 * Ids of the people whose dossier is signed and waits for the countersignature
 * (Chiffres). Ids only, nothing of the dossier.
 */
export async function dossiersToCountersign(db: DbOrTx): Promise<string[]> {
  const rows = await db.dossierSubmission.findMany({
    where: { status: "SIGNED" },
    distinct: ["personId"],
    select: { personId: true },
  });
  return rows.map((r) => r.personId);
}

/**
 * GDPR purge (step 14): identifiers of the dossier rows of a person and the
 * storage keys of the files attached to her drafts. Nothing else is read.
 */
export async function dossierFootprint(
  db: DbOrTx,
  personId: string,
): Promise<{
  rowIds: string[];
  storageKeys: string[];
  emails: (string | null)[];
  names: { lastName: string; firstName: string }[];
}> {
  const submissions = await db.dossierSubmission.findMany({
    where: { personId },
    select: { id: true, data: true, schemaVersion: true },
  });
  const answers = submissions.map((s) => migrateDossierData(s.data, s.schemaVersion).data);
  const submissionIds = submissions.map((s) => s.id);
  const [attachments, signatures, challenges, links] = await Promise.all([
    db.dossierAttachment.findMany({
      where: { submissionId: { in: submissionIds } },
      select: { id: true, storageKey: true },
    }),
    db.signature.findMany({
      where: { submissionId: { in: submissionIds } },
      select: { id: true, imageKey: true, verifiedEmail: true, signerRole: true },
    }),
    db.otpChallenge.findMany({
      where: { submissionId: { in: submissionIds } },
      select: { id: true, email: true },
    }),
    db.dossierLink.findMany({ where: { personId }, select: { id: true } }),
  ]);
  return {
    /**
     * Hers and her parent's, never the responsible's who countersigned. Signed by the link
     * (ADR-072), a dossier has them in its answers only.
     */
    emails: [
      ...signatures.flatMap((g) =>
        g.signerRole === "CRF_REPRESENTATIVE" ? [] : [g.verifiedEmail],
      ),
      ...challenges.map((c) => c.email),
      ...answers.flatMap((a) => [
        a.contact?.email ?? null,
        a.contact?.proEmail ?? null,
        a.crf?.crfEmail ?? null,
        a.guardian?.email ?? null,
      ]),
    ],
    /** As typed in each dossier: her files are named after them. */
    names: answers.flatMap(({ identity }) =>
      identity?.lastName && identity.firstName
        ? [{ lastName: identity.lastName, firstName: identity.firstName }]
        : [],
    ),
    rowIds: [
      ...submissionIds,
      ...[...attachments, ...signatures, ...challenges, ...links].map((r) => r.id),
    ],
    storageKeys: [
      ...attachments.map((a) => a.storageKey),
      ...signatures.flatMap((g) => (g.imageKey ? [g.imageKey] : [])),
    ],
  };
}

/**
 * Every dossier of a person, for her GDPR export (step 14): status,
 * dates and the data she typed. Journaled (`SENSITIVE_VIEW`, « export RGPD »).
 */
export async function dossiersForGdprExport(db: DbOrTx, actor: Actor, personId: string) {
  const facts = (await loadPersonFactsMany(db, [personId])).get(personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "person.gdprExport", { person: facts });
  const rows = await db.dossierSubmission.findMany({
    where: { personId },
    orderBy: { createdAt: "asc" },
    select: {
      status: true,
      schemaVersion: true,
      submittedAt: true,
      signedAt: true,
      completedAt: true,
      data: true,
      attachments: { select: { kind: true, fileName: true } },
      signatures: {
        select: {
          signerRole: true,
          signerName: true,
          signerQuality: true,
          method: true,
          signedAt: true,
        },
      },
    },
  });
  await db.accessLog.create({
    data: { userId: actor.userId, personId, scope: "SENSITIVE_VIEW", context: "export RGPD" },
  });
  return rows;
}

// ---------------------------------------------------------------------------
// Erasure of the address and birth once the NIVOL is added (ADR-084). These
// functions decide nothing: `eraseIfReady` (sensitive.ts) is their only caller
// for an erasure. The answers are read and changed as stored, whatever their
// version: a section today's shape cannot read may still hold a birth.
// ---------------------------------------------------------------------------

/**
 * Is a dossier of the person being typed, signed or countersigned? Sent,
 * signed, or a draft while one of her links still works. Takes no lock: a
 * signature under way holds its dossier and then needs the person's row.
 */
export async function dossierInProgress(db: DbOrTx, personId: string, now: Date): Promise<boolean> {
  const rows = await db.dossierSubmission.findMany({
    where: { personId, status: { in: ["DRAFT", "SUBMITTED", "SIGNED"] } },
    select: { status: true },
  });
  if (rows.some((r) => r.status !== "DRAFT")) return true;
  if (rows.length === 0) return false;
  return hasWorkingLink(db, personId, now);
}

const IN_PROGRESS: readonly SubmissionStatus[] = ["SUBMITTED", "SIGNED"];

/** What the dossiers say, read under their locks. */
export interface LockedDossiers {
  /** Sent, signed, or held by another transaction: nothing may be erased. */
  inProgress: boolean;
  births: Date[];
  /** See `readDossierBirth`. */
  unreadable: boolean;
}

/**
 * Locks every dossier of the person, by id, and reads again their status and
 * their birth dates. The caller holds the lock of the person: no dossier can be
 * added meanwhile. Never waits: a dossier held by another transaction is being
 * sent or signed, and that transaction may itself need the person's row.
 */
export async function lockDossiersForErasure(tx: Tx, personId: string): Promise<LockedDossiers> {
  const total = await tx.dossierSubmission.count({ where: { personId } });
  const rows = await tx.$queryRaw<{ status: SubmissionStatus; data: unknown }[]>`
    SELECT status::text AS status, data FROM dossier_submissions
    WHERE person_id = ${personId} ORDER BY id FOR UPDATE SKIP LOCKED`;
  const read = rows.map((r) => readDossierBirth(r.data));
  return {
    inProgress:
      rows.length < total || rows.some((r) => r.status === "SUBMITTED" || r.status === "SIGNED"),
    births: read.flatMap((r) => r.birth ?? []),
    unreadable: read.some((r) => r.unreadable),
  };
}

/**
 * Removes the address and / or the birth (nine keys at most) and / or the whole
 * section of the person to notify from **every** dossier of a person (or only
 * from `ids`), and nothing else: `updated_at` does
 * not move, the latest dossier is found by it. Returns the number of dossiers changed.
 */
export async function eraseDossierAnswers(
  tx: Tx,
  personId: string,
  what: { address?: boolean; birth?: boolean; contacts?: boolean },
  ids: readonly string[] | null = null,
): Promise<number> {
  const contact = what.address ? [...ADDRESS_FIELDS] : [];
  const identity = what.birth ? [...BIRTH_FIELDS] : [];
  const sections = what.contacts ? ["emergency"] : [];
  return tx.$executeRaw`
    UPDATE dossier_submissions SET data = CASE
        WHEN jsonb_typeof(data -> 'emergency') = 'object' THEN data - ${sections}::text[] ELSE data END
      || CASE WHEN jsonb_typeof(data -> 'contact') = 'object'
           THEN jsonb_build_object('contact', (data -> 'contact') - ${contact}::text[])
           ELSE '{}'::jsonb END
      || CASE WHEN jsonb_typeof(data -> 'identity') = 'object'
           THEN jsonb_build_object('identity', (data -> 'identity') - ${identity}::text[])
           ELSE '{}'::jsonb END
    WHERE person_id = ${personId}
      AND (${ids === null} OR id = ANY(${ids ?? []}::text[])) AND (
      (jsonb_typeof(data -> 'contact') = 'object' AND (data -> 'contact') ?| ${contact}::text[])
      OR (jsonb_typeof(data -> 'identity') = 'object' AND (data -> 'identity') ?| ${identity}::text[])
      OR (${what.contacts === true} AND jsonb_typeof(data -> 'emergency') = 'object'
        AND data -> 'emergency' <> '{}'::jsonb)
    )`;
}

/** Anything at all about the person to notify. */
const holdsContact = (section: unknown) =>
  section !== null &&
  typeof section === "object" &&
  Object.values(section).some((value) => !isEmpty(value));

const holds = (section: unknown, fields: readonly string[]) =>
  section !== null &&
  typeof section === "object" &&
  fields.some((f) => {
    const value = (section as Record<string, unknown>)[f];
    return value !== undefined && value !== null && value !== "";
  });

/** What her dossiers hold, without a lock: to announce an erasure or say that one is late. */
export interface DossierHoldings {
  births: Date[];
  /** See `readDossierBirth`. */
  unreadable: boolean;
  /** Only unsent drafts are unreadable: a birth typed halfway, whose link no longer works. */
  unreadableDraft: boolean;
  address: boolean;
  birth: boolean;
  contacts: boolean;
}

/** `ids`: `address`, `birth` and `contacts` speak of these dossiers only, the births of all of them. */
export async function dossierHoldings(
  db: DbOrTx,
  personId: string,
  ids: readonly string[] | null = null,
): Promise<DossierHoldings> {
  const rows = await db.dossierSubmission.findMany({
    where: { personId },
    select: { id: true, status: true, data: true },
  });
  return holdingsOf(rows, ids);
}

function holdingsOf(
  rows: readonly { id: string; status: SubmissionStatus; data: unknown }[],
  ids: readonly string[] | null,
): DossierHoldings {
  const read = rows.map((r) => {
    const data = (r.data ?? {}) as Record<string, unknown>;
    return {
      status: r.status,
      ...readDossierBirth(r.data),
      address: (!ids || ids.includes(r.id)) && holds(data.contact, ADDRESS_FIELDS),
      place: (!ids || ids.includes(r.id)) && holds(data.identity, BIRTH_FIELDS),
      contacts: (!ids || ids.includes(r.id)) && holdsContact(data.emergency),
    };
  });
  const unreadable = read.filter((r) => r.unreadable);
  return {
    births: read.flatMap((r) => r.birth ?? []),
    unreadable: unreadable.length > 0,
    unreadableDraft: unreadable.length > 0 && unreadable.every((r) => r.status === "DRAFT"),
    address: read.some((r) => r.address),
    birth: read.some((r) => r.place),
    contacts: read.some((r) => r.contacts),
  };
}

/** Apart from `covered`, does a dossier hold anything that an erasure removes, or something unreadable? */
export async function otherDossiersHold(
  db: DbOrTx,
  personId: string,
  covered: readonly string[],
): Promise<boolean> {
  const others = await db.dossierSubmission.findMany({
    where: { personId, id: { notIn: [...covered] } },
    select: { id: true },
  });
  const ids = others.map((d) => d.id);
  const { address, birth, contacts, unreadable } = await dossierHoldings(db, personId, ids);
  return address || birth || contacts || unreadable;
}

/**
 * The dossiers created or sent during an application, that hold an address, a
 * birth or a person to notify (or something nobody can read).
 */
export async function dossiersBroughtBy(
  db: DbOrTx,
  personId: string,
  application: { from: Date; to: Date },
): Promise<string[]> {
  const during = { gte: application.from, lte: application.to };
  const rows = await db.dossierSubmission.findMany({
    where: { personId, OR: [{ createdAt: during }, { submittedAt: during }] },
    select: { id: true, data: true },
  });
  return rows.filter(({ data }) => bringsSomething(data)).map((r) => r.id);
}

function bringsSomething(data: unknown): boolean {
  const { contact, identity, emergency } = (data ?? {}) as Record<string, unknown>;
  return (
    holds(contact, ADDRESS_FIELDS) ||
    holds(identity, BIRTH_FIELDS) ||
    holdsContact(emergency) ||
    readDossierBirth(data).unreadable
  );
}

/**
 * Would an attestation made from the latest complete dossier have no date of
 * birth? Read as the PDF reads it: a section refused by the schema is empty.
 * False without a complete dossier.
 */
export async function completeWithoutBirth(db: DbOrTx, personId: string): Promise<boolean> {
  const dossier = await latestComplete(db, personId);
  if (!dossier) return false;
  return printsNoBirth(
    await db.dossierSubmission.findUniqueOrThrow({
      where: { id: dossier.id },
      select: { data: true, schemaVersion: true },
    }),
  );
}

const printsNoBirth = (dossier: { data: unknown; schemaVersion: number }) =>
  !parseIsoDay(migrateDossierData(dossier.data, dossier.schemaVersion).data.identity?.birthDate);

/** The latest complete dossier of a person, if any (id and completion date). */
export async function latestComplete(db: DbOrTx, personId: string) {
  return db.dossierSubmission.findFirst({
    where: { personId, status: "COMPLETE" },
    orderBy: { completedAt: "desc" },
    select: { id: true, completedAt: true },
  });
}

/**
 * Writes an address and a birth typed again into the latest complete dossier
 * (an empty value is an absent key, as in a dossier just sent). `updated_at`
 * does not move. A section that is not an object is replaced: nothing could read
 * it. Returns the dossier written, or null without one.
 */
export async function enterDossierAnswers(
  tx: Tx,
  personId: string,
  input: AddressAndBirth,
): Promise<string | null> {
  const dossier = await latestComplete(tx, personId);
  if (!dossier) return null;
  const given = (fields: readonly (keyof AddressAndBirth)[]) =>
    JSON.stringify(
      Object.fromEntries(
        fields.flatMap((f) => {
          const value = input[f];
          if (value === null || value === "") return [];
          return [[f, value instanceof Date ? value.toISOString().slice(0, 10) : value]];
        }),
      ),
    );
  const written = await tx.$executeRaw`
    UPDATE dossier_submissions SET data = data
      || jsonb_build_object(
        'contact', CASE WHEN jsonb_typeof(data -> 'contact') = 'object' THEN data -> 'contact'
          ELSE '{}'::jsonb END - ${[...ADDRESS_FIELDS]}::text[]
          || ${given(ADDRESS_FIELDS)}::jsonb,
        'identity', CASE WHEN jsonb_typeof(data -> 'identity') = 'object' THEN data -> 'identity'
          ELSE '{}'::jsonb END - ${[...BIRTH_FIELDS]}::text[]
          || ${given(BIRTH_FIELDS)}::jsonb)
    WHERE id = ${dossier.id} AND jsonb_typeof(data) = 'object'`;
  return written > 0 ? dossier.id : null;
}

/** The attestation filed for the current NIVOL: which document, and its hash. */
export interface FiledAttestation {
  documentId: string;
  sha256: string;
}

/** End of the name under which the hash of an attestation made with a NIVOL is kept. */
export const NIVOL_VERSION = /\(NIVOL [^)]*\)$/;

/**
 * When the NIVOL of a person was added or corrected for the last time (`first`:
 * for the first time). The audit says it; without a trace, her last finished
 * application. Null: nobody knows.
 */
async function nivolAddedAt(
  db: DbOrTx,
  personId: string,
  which: "first" | "last",
): Promise<Date | null> {
  const entries = await db.auditLog.findMany({
    where: { entity: "Person", entityId: personId, field: "nivol" },
    orderBy: { at: which === "first" ? "asc" : "desc" },
    select: { at: true, newValue: true },
  });
  const added = entries.find((e) => e.newValue !== null);
  if (added) return added.at;
  const finished = await db.candidacy.findFirst({
    where: { personId, stage: "DONE", closedAt: { not: null } },
    orderBy: { closedAt: "desc" },
    select: { closedAt: true },
  });
  return finished?.closedAt ?? null;
}

/**
 * The attestations that may count for the latest complete dossier, the best
 * first: the active ones (UL copy) whose hash is recorded for `nivol` (null: for
 * any NIVOL), then those a responsible filed by hand, only if they were filed
 * after this dossier was complete **and** after the NIVOL was added. In doubt,
 * they do not count. The files are read back by `attestationFile`.
 */
export async function recordedAttestations(
  db: DbOrTx,
  personId: string,
  nivol: string | null,
): Promise<RecordedAttestation[]> {
  const dossier = await latestComplete(db, personId);
  if (!dossier) return [];
  const signature = await db.signature.findFirst({
    where: { submissionId: dossier.id, signerRole: "VOLUNTEER" },
    select: { documentHashes: true },
  });
  const documents = await db.document.findMany({
    where: {
      personId,
      kind: "APTITUDE",
      copy: "UL",
      archivedAt: null,
      fileMissing: false,
      OR: [{ submissionId: dossier.id }, { submissionId: null }],
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    select: APTITUDE_SELECT,
  });
  const added = documents.some((d) => d.submissionId === null)
    ? await nivolAddedAt(db, personId, nivol === null ? "first" : "last")
    : null;
  return attestationsAmong(documents, {
    nivol,
    hashes: signature?.documentHashes,
    completedAt: dossier.completedAt,
    added,
  });
}

const APTITUDE_SELECT = {
  id: true,
  sha256: true,
  storageKey: true,
  submissionId: true,
  createdAt: true,
} as const;

/** `documents`: hers, the best first, of the latest complete dossier or filed by hand. */
function attestationsAmong(
  documents: readonly {
    id: string;
    sha256: string;
    storageKey: string;
    submissionId: string | null;
    createdAt: Date;
  }[],
  about: { nivol: string | null; hashes: unknown; completedAt: Date | null; added: Date | null },
): RecordedAttestation[] {
  const { nivol, completedAt, added } = about;
  const recorded = Object.entries((about.hashes ?? {}) as Record<string, unknown>)
    .filter(([name]) =>
      nivol === null ? NIVOL_VERSION.test(name) : name.endsWith(`(NIVOL ${nivol})`),
    )
    .map(([, hash]) => hash);
  const made = documents.filter((d) => d.submissionId !== null && recorded.includes(d.sha256));
  const byHand = documents.filter(
    (d) =>
      d.submissionId === null &&
      added &&
      completedAt &&
      d.createdAt > added &&
      d.createdAt > completedAt,
  );
  return [...made, ...byHand].map((d) => ({
    documentId: d.id,
    sha256: d.sha256,
    storageKey: d.storageKey,
    byHand: d.submissionId === null,
  }));
}

export interface RecordedAttestation extends FiledAttestation {
  storageKey: string;
  /** Filed by a responsible, not made by Binivole. */
  byHand: boolean;
}

/**
 * The first of these attestations whose file is read back with its hash: when
 * the one Binivole made is lost, one filed by hand counts. Null when none is, or
 * the storage is out of reach.
 */
export async function attestationFile(
  storage: () => StorageService,
  recorded: readonly RecordedAttestation[],
): Promise<FiledAttestation | null> {
  for (const { documentId, sha256, storageKey } of recorded) {
    try {
      if (sha256Hex(await storage().get(storageKey)) === sha256) return { documentId, sha256 };
    } catch {
      // Lost, or out of reach: the next one.
    }
  }
  return null;
}

/** Did a parent sign one of her dossiers, whatever became of it? */
export async function parentSigned(db: DbOrTx, personId: string): Promise<boolean> {
  return (
    (await db.signature.count({ where: { submission: { personId }, signerRole: "PARENT" } })) > 0
  );
}

/** What the dossiers of one person say about an erasure: the rules above, without a query. */
export interface DossierFacts {
  inProgress: boolean;
  /** See `latestComplete`. */
  complete: { id: string } | null;
  /** See `parentSigned`. */
  parentSigned: boolean;
  /** See `completeWithoutBirth`. */
  withoutBirth: boolean;
  /** See `dossierHoldings`. */
  holdings: (ids: readonly string[] | null) => DossierHoldings;
  /** See `dossiersBroughtBy`. */
  broughtBy: (application: { from: Date; to: Date }) => string[];
  /** See `recordedAttestations`; `added`: when that NIVOL was added. */
  attestations: (nivol: string | null, added: Date | null) => RecordedAttestation[];
}

/**
 * The same facts for many people, in four queries whatever their number, without
 * a lock: to say that an erasure is late, never to erase.
 */
export async function dossierFacts(
  db: DbOrTx,
  personIds: readonly string[],
  now: Date,
): Promise<(personId: string) => DossierFacts> {
  const among = { personId: { in: [...personIds] } };
  const dossiers = await db.dossierSubmission.findMany({
    where: among,
    // The order of `latestComplete`.
    orderBy: { completedAt: "desc" },
    select: {
      id: true,
      personId: true,
      status: true,
      data: true,
      schemaVersion: true,
      createdAt: true,
      submittedAt: true,
      completedAt: true,
    },
  });
  const links = await db.dossierLink.findMany({
    where: { ...among, revokedAt: null, usedAt: null, expiresAt: { gt: now } },
    select: { personId: true },
  });
  const signatures = await db.signature.findMany({
    where: {
      OR: [
        { submission: { ...among, status: "COMPLETE" }, signerRole: "VOLUNTEER" },
        { submission: among, signerRole: "PARENT" },
      ],
    },
    select: { submissionId: true, signerRole: true, documentHashes: true },
  });
  const documents = await db.document.findMany({
    where: { ...among, kind: "APTITUDE", copy: "UL", archivedAt: null, fileMissing: false },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    select: { ...APTITUDE_SELECT, personId: true },
  });
  const dossiersOf = Map.groupBy(dossiers, (d) => d.personId);
  const documentsOf = Map.groupBy(documents, (d) => d.personId);
  const linked = new Set(links.map((l) => l.personId));
  const byParent = new Set(
    signatures.filter((s) => s.signerRole === "PARENT").map((s) => s.submissionId),
  );
  return (personId) => {
    const rows = dossiersOf.get(personId) ?? [];
    const complete = rows.find((r) => r.status === "COMPLETE") ?? null;
    return {
      inProgress:
        rows.some((r) => IN_PROGRESS.includes(r.status)) ||
        (rows.some((r) => r.status === "DRAFT") && linked.has(personId)),
      complete,
      parentSigned: rows.some((r) => byParent.has(r.id)),
      withoutBirth: complete !== null && printsNoBirth(complete),
      holdings: (ids) => holdingsOf(rows, ids),
      broughtBy: ({ from, to }) => {
        const during = (d: Date | null) => d !== null && d >= from && d <= to;
        return rows
          .filter((r) => (during(r.createdAt) || during(r.submittedAt)) && bringsSomething(r.data))
          .map((r) => r.id);
      },
      attestations: (nivol, added) =>
        complete
          ? attestationsAmong(
              (documentsOf.get(personId) ?? []).filter(
                (d) => d.submissionId === null || d.submissionId === complete.id,
              ),
              {
                nivol,
                added,
                hashes: signatures.find(
                  (s) => s.signerRole === "VOLUNTEER" && s.submissionId === complete.id,
                )?.documentHashes,
                completedAt: complete.completedAt,
              },
            )
          : [],
    };
  };
}
