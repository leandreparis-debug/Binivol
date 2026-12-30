import { Prisma, type PersonSensitive } from "@/generated/prisma/client";
import { adultBornOnOrBefore, ageOn, isMinorOn } from "@/lib/age";
import { toParisDay } from "@/lib/dates";
import { withAudit, type AuditRecorder } from "./audit";
import { announcementOf, type ErasureAnnouncement } from "@/lib/candidacyForms";
import {
  AUTOMATION_KEYS,
  automationSettings,
  erasureSwitch,
  type ErasureSwitch,
} from "./automationSettings";
import type { DbOrTx, Tx } from "./db";
import { inTransaction } from "./db";
import {
  attestationFile,
  completeWithoutBirth,
  dossierFacts,
  dossierHoldings,
  dossierInProgress,
  dossiersBroughtBy,
  enterDossierAnswers,
  eraseDossierAnswers,
  latestComplete,
  lockDossiersForErasure,
  otherDossiersHold,
  parentSigned,
  recordedAttestations,
  type DossierHoldings,
  type FiledAttestation,
  type RecordedAttestation,
} from "./dossier/store";
import {
  ADDRESS_FIELDS,
  BIRTH_FIELDS,
  erasurePlan,
  youngestBirth,
  type AddressAndBirth,
  type ErasureFacts,
  type OverdueErasure,
  type WaitReason,
} from "./erasure";
import { DomainError } from "./errors";
import type {
  CandidacyStage,
  Civility,
  DocumentCopy,
  DocumentKind,
} from "@/generated/prisma/enums";
import { authorize, can, ForbiddenError } from "./policy/can";
import { getStorage, type StorageService } from "./storage";
import { loadPersonFacts } from "./policy/facts";
import type { Actor, PersonFacts } from "./policy/types";

/**
 * **The only path to sensitive data** (birth, address, people to notify, B3,
 * parental authorisation, documents). Each read is authorised by the policy
 * and journaled in `access_logs` in the same transaction as the read. A
 * refusal reads nothing and writes nothing.
 *
 * An architecture test fails if `personSensitive`, `emergencyContact` or
 * `document` are queried anywhere else in `src/` (tests excepted).
 */

export interface SensitiveView {
  personId: string;
  birthDate: Date | null;
  birthCity: string | null;
  birthDepartment: string | null;
  birthCountry: string | null;
  street: string | null;
  addressComplement: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  /** When the address, the birth were erased (ADR-084); null when they never were. */
  addressErasedAt: Date | null;
  birthErasedAt: Date | null;
  /** The same for the people to notify (ADR-093). */
  contactsErasedAt: Date | null;
  b3CheckedAt: Date | null;
  /** Null when unknown (empty legacy cell). */
  parentalAuthorization: boolean | null;
  parentalAuthorizationDate: Date | null;
  emergencyContacts: {
    id: string;
    position: number;
    civility: Civility | null;
    lastName: string;
    firstName: string | null;
    relationship: string | null;
    street: string | null;
    postalCode: string | null;
    city: string | null;
    country: string | null;
    phone1: string | null;
    phone2: string | null;
    email: string | null;
  }[];
}

async function personFactsOrThrow(db: DbOrTx, personId: string) {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  return facts;
}

/**
 * Reads the sensitive data of a person for `actor`, and journals the
 * consultation (`SENSITIVE_VIEW`, `context` = page or action).
 *
 * @throws {ForbiddenError} when `person.sensitive.read` is refused.
 */
export async function readPersonSensitive(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  context: string,
): Promise<SensitiveView> {
  const facts = await personFactsOrThrow(db, personId);
  authorize(actor, "person.sensitive.read", { person: facts });
  return inTransaction(db, async (tx) => {
    const [sensitive, contacts] = await Promise.all([
      tx.personSensitive.findUnique({ where: { personId } }),
      tx.emergencyContact.findMany({ where: { personId }, orderBy: { position: "asc" } }),
    ]);
    await tx.accessLog.create({
      data: { userId: actor.userId, personId, scope: "SENSITIVE_VIEW", context },
    });
    return {
      personId,
      birthDate: sensitive?.birthDate ?? null,
      birthCity: sensitive?.birthCity ?? null,
      birthDepartment: sensitive?.birthDepartment ?? null,
      birthCountry: sensitive?.birthCountry ?? null,
      street: sensitive?.street ?? null,
      addressComplement: sensitive?.addressComplement ?? null,
      postalCode: sensitive?.postalCode ?? null,
      city: sensitive?.city ?? null,
      country: sensitive?.country ?? null,
      addressErasedAt: sensitive?.addressErasedAt ?? null,
      birthErasedAt: sensitive?.birthErasedAt ?? null,
      contactsErasedAt: sensitive?.contactsErasedAt ?? null,
      b3CheckedAt: sensitive?.b3CheckedAt ?? null,
      parentalAuthorization: sensitive?.parentalAuthorization ?? null,
      parentalAuthorizationDate: sensitive?.parentalAuthorizationDate ?? null,
      emergencyContacts: contacts.map((c) => ({
        id: c.id,
        position: c.position,
        civility: c.civility,
        lastName: c.lastName,
        firstName: c.firstName,
        relationship: c.relationship,
        street: c.street,
        postalCode: c.postalCode,
        city: c.city,
        country: c.country,
        phone1: c.phone1,
        phone2: c.phone2,
        email: c.email,
      })),
    };
  });
}

/** Somebody to notify, as « Personne à prévenir » shows her: no address. */
export interface EmergencyContactView {
  id: string;
  civility: Civility | null;
  firstName: string | null;
  lastName: string;
  relationship: string | null;
  phone1: string | null;
  phone2: string | null;
  email: string | null;
}

/**
 * Reads only the people to notify, without the rest of the sensitive data.
 * Journaled like `readPersonSensitive` (`SENSITIVE_VIEW`, its own `context`).
 *
 * @throws {ForbiddenError} when `person.sensitive.read` is refused.
 */
export async function readEmergencyContacts(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  context: string,
): Promise<EmergencyContactView[]> {
  const facts = await personFactsOrThrow(db, personId);
  authorize(actor, "person.sensitive.read", { person: facts });
  return inTransaction(db, async (tx) => {
    const contacts = await tx.emergencyContact.findMany({
      where: { personId },
      orderBy: { position: "asc" },
      select: {
        id: true,
        civility: true,
        firstName: true,
        lastName: true,
        relationship: true,
        phone1: true,
        phone2: true,
        email: true,
      },
    });
    await tx.accessLog.create({
      data: { userId: actor.userId, personId, scope: "SENSITIVE_VIEW", context },
    });
    return contacts;
  });
}

export interface DocumentView {
  id: string;
  personId: string;
  kind: string;
  copy: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  fileMissing: boolean;
}

/**
 * Reads the metadata of a document (the bytes come later from
 * StorageService) and journals the consultation (`DOCUMENT_VIEW`).
 *
 * @throws {ForbiddenError} when `document.read` is refused.
 */
export async function readDocument(
  db: DbOrTx,
  actor: Actor,
  documentId: string,
  context: string,
): Promise<DocumentView> {
  const owner = await db.document.findUnique({
    where: { id: documentId },
    select: { personId: true, archivedAt: true },
  });
  if (!owner) throw new DomainError("INVALID_DATA", "Document introuvable.");
  const person = await personFactsOrThrow(db, owner.personId);
  authorize(actor, "document.read", { person });
  // An archived document has its own action (`document.archived.read`).
  if (owner.archivedAt) authorize(actor, "document.archived.read", { person });
  return inTransaction(db, async (tx) => {
    const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId } });
    await tx.accessLog.create({
      data: { userId: actor.userId, personId: doc.personId, scope: "DOCUMENT_VIEW", context },
    });
    return {
      id: doc.id,
      personId: doc.personId,
      kind: doc.kind,
      copy: doc.copy,
      storageKey: doc.storageKey,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      sha256: doc.sha256,
      fileMissing: doc.fileMissing,
    };
  });
}

export { ForbiddenError };

/** Owner of a document (resource of the archive action), or null. */
export async function documentOwner(db: DbOrTx, documentId: string): Promise<string | null> {
  const row = await db.document.findUnique({
    where: { id: documentId },
    select: { personId: true },
  });
  return row?.personId ?? null;
}

export interface NewDocumentRow {
  personId: string;
  kind: DocumentKind;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  expiresAt: Date | null;
}

/**
 * Inserts the row of an uploaded document (after the file is stored), audited
 * with masked file name, key and hash. The caller authorised `document.upload`.
 */
export async function insertDocumentRow(
  db: DbOrTx,
  actor: Actor,
  data: NewDocumentRow,
): Promise<string> {
  return withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    const row = await tx.document.create({
      data: {
        ...data,
        copy: "UL",
        uploadedById: actor.userId,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("Document", row.id, row);
    return row.id;
  });
}

/**
 * Archives a document (never deleted: the file stays in the storage). The
 * caller authorised `document.upload` on its owner.
 */
export async function archiveDocumentRow(
  db: DbOrTx,
  actor: Actor,
  documentId: string,
): Promise<void> {
  await withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    const { count } = await tx.document.updateMany({
      where: { id: documentId, archivedAt: null },
      data: { archivedAt: new Date(), updatedById: actor.userId },
    });
    if (count === 0) throw new DomainError("INVALID_DATA", "Document introuvable ou déjà archivé.");
    audit.archived("Document", documentId);
  });
}

/** A document of the « Documents » tab (metadata only, no storage key). */
export interface DocumentListItem {
  id: string;
  kind: DocumentKind;
  copy: DocumentCopy;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  fileMissing: boolean;
  expiresAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  uploadedBy: string | null;
}

/**
 * Documents of a person (`document.read`). Archived documents are included
 * with `document.archived.read`. Listing metadata is not a
 * consultation: the access log is written when a file is opened
 * (`readDocument`, route `GET /api/documents/[id]`).
 */
export async function listPersonDocuments(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts?: PersonFacts,
): Promise<DocumentListItem[]> {
  const person = facts ?? (await personFactsOrThrow(db, personId));
  authorize(actor, "document.read", { person });
  const withArchived = can(actor, "document.archived.read", { person }).allowed;
  const rows = await db.document.findMany({
    where: { personId, ...(withArchived ? {} : { archivedAt: null }) },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      kind: true,
      copy: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      fileMissing: true,
      expiresAt: true,
      archivedAt: true,
      createdAt: true,
      uploadedBy: { select: { name: true } },
    },
  });
  return rows.map(({ uploadedBy, ...row }) => ({ ...row, uploadedBy: uploadedBy?.name ?? null }));
}

// ---------------------------------------------------------------------------
// Age (step 5). The directory and the person page show the age and a « Mineur »
// pill, and filter minors: they need the birth date, which is sensitive. Only
// the **derived** age leaves this module — never the birth date itself — so
// these reads are not journaled (no birth date is shown). The full sensitive
// block stays behind `readPersonSensitive`, which is journaled.
// ---------------------------------------------------------------------------

/** Age of each person on `day` (null when the birth date is unknown). Missing ids → null. */
export async function agesOf(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>(personIds.map((id) => [id, null]));
  if (personIds.length === 0) return result;
  const rows = await db.personSensitive.findMany({
    where: { personId: { in: [...personIds] }, birthDate: { not: null } },
    select: { personId: true, birthDate: true },
  });
  for (const row of rows) result.set(row.personId, ageOn(row.birthDate, day));
  return result;
}

/**
 * SQL condition on `persons p`: the person is a minor on `day` (known birth
 * date, less than 18 years old). For the directory's « Mineur » filter.
 */
export function minorSql(day: Date): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM person_sensitive s
    WHERE s.person_id = p.id AND s.birth_date > ${adultBornOnOrBefore(day)}::date
  )`;
}

/**
 * SQL condition on `persons p`, for « Fiche à corriger » (mirror of
 * `recordProblems`): a minor without parental authorisation, or no birth date
 * for somebody without a NIVOL. It says who, never the values.
 */
export function sensitiveProblemSql(day: Date): Prisma.Sql {
  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM person_sensitive s
      WHERE s.person_id = p.id AND s.birth_date > ${adultBornOnOrBefore(day)}::date
        AND s.parental_authorization IS NOT TRUE
    )
    OR (p.nivol IS NULL AND NOT EXISTS (
      SELECT 1 FROM person_sensitive s WHERE s.person_id = p.id AND s.birth_date IS NOT NULL
    )))`;
}

// ---------------------------------------------------------------------------
// Import of the legacy workbook (step 4). The import is authorised by
// `import.run` before it starts; it compares and writes sensitive
// values here, so this module stays the only one touching these tables. Every
// change is audited with masked values (no access log: no one views them).
// ---------------------------------------------------------------------------

/** Sensitive fields carried by the workbook (Benevoles and Prospects). */
// A type alias (not an interface) so it is assignable to Record<string, unknown>.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ImportedSensitive = {
  /** Absent: left out of the import (ADR-084). Null: an empty cell. */
  birthDate?: Date | null;
  b3CheckedAt?: Date | null;
  parentalAuthorization?: boolean | null;
  parentalAuthorizationDate?: Date | null;
};

/** What the page holds, and when something of it was erased. */
export type StoredSensitive = ImportedSensitive & {
  id: string;
  addressErasedAt: Date | null;
  birthErasedAt: Date | null;
  contactsErasedAt: Date | null;
};

/** Current sensitive values of people, for the import's comparison. */
export async function loadSensitiveForImport(
  tx: DbOrTx,
  personIds: string[],
): Promise<Map<string, StoredSensitive>> {
  if (personIds.length === 0) return new Map();
  const rows = await tx.personSensitive.findMany({
    where: { personId: { in: personIds } },
    select: {
      id: true,
      personId: true,
      birthDate: true,
      b3CheckedAt: true,
      parentalAuthorization: true,
      parentalAuthorizationDate: true,
      addressErasedAt: true,
      birthErasedAt: true,
      contactsErasedAt: true,
    },
  });
  return new Map(rows.map(({ personId, ...rest }) => [personId, rest]));
}

/**
 * Locks a person, then reads her sensitive values again: an erasure committed
 * since `loadSensitiveForImport` must win over the workbook.
 */
export async function lockSensitiveForImport(
  tx: Tx,
  personId: string,
): Promise<{
  hasNivol: boolean;
  stored: StoredSensitive | undefined;
  unknownBirth: UnknownBirth | undefined;
}> {
  const { person } = await lockPerson(tx, personId);
  const stored = (await loadSensitiveForImport(tx, [personId])).get(personId);
  const unknownBirth = (await unknownBirths(tx, [personId])).get(personId);
  return { hasNivol: (person?.nivol ?? null) !== null, stored, unknownBirth };
}

/** A birth known nowhere. `parentInvolved`: a parent signed or authorised, she may be a minor. */
export interface UnknownBirth {
  parentInvolved: boolean;
}

/**
 * Who among these people holds an address, a place of birth or a person to
 * notify, but no birth date anywhere, and had nothing erased? Without that date nobody can decide the
 * erasure: the workbook may still bring it. The page does not say that a birth
 * went with an abandoned return: the audit does.
 */
export async function unknownBirths(
  db: DbOrTx,
  personIds: readonly string[],
): Promise<Map<string, UnknownBirth>> {
  const pages = await db.personSensitive.findMany({
    where: {
      personId: { in: [...personIds] },
      birthDate: null,
      birthErasedAt: null,
      addressErasedAt: null,
      contactsErasedAt: null,
    },
    select: { personId: true },
  });
  const erasures = await db.auditLog.findMany({
    where: { entity: "SensitiveErasure", entityId: { in: pages.map((p) => p.personId) } },
    select: { entityId: true, field: true, newValue: true },
  });
  const erased = new Set(
    erasures.filter((e) => e.field !== "copied" && namesBirth(e.newValue)).map((e) => e.entityId),
  );
  const unknown = new Map<string, UnknownBirth>();
  for (const { personId } of pages) {
    if (erased.has(personId)) continue;
    const { page, births, unreadable, address, birth, contacts } = await held(db, personId);
    if (births.length > 0 || unreadable || !(address || birth || contacts)) continue;
    unknown.set(personId, { parentInvolved: await parentKnown(db, personId, page) });
  }
  return unknown;
}

/**
 * Was the page changed in Binivole since `since` (its last import)? What the
 * erasure writes about itself does not count: its mark, its dates, and the birth
 * of a minor that it copies from a dossier.
 */
export async function sensitiveChangedSince(
  tx: Tx,
  personId: string,
  rowId: string,
  since: Date | null,
): Promise<boolean> {
  const after = since ? { at: { gt: since } } : {};
  const entries = await tx.auditLog.findMany({
    where: { entity: "PersonSensitive", entityId: rowId, action: { not: "IMPORT" }, ...after },
    select: { action: true, field: true, newValue: true, at: true },
  });
  if (entries.length === 0) return false;
  const erasures = await tx.auditLog.findMany({
    where: { entity: "SensitiveErasure", entityId: personId, ...after },
    select: { at: true },
  });
  // The entries of one transaction share the same instant (`withAudit`).
  const erasedAt = new Set(erasures.map((e) => e.at.getTime()));
  const own = new Set<string | null>([
    "erasureDueAt",
    "addressErasedAt",
    "birthErasedAt",
    "contactsErasedAt",
  ]);
  return entries.some((e) => {
    if (e.action === "CREATE") {
      // Only `setMark` creates a page that already carries the mark.
      return !(e.newValue as Record<string, unknown> | null)?.erasureDueAt;
    }
    return !own.has(e.field) && !(e.field === "birthDate" && erasedAt.has(e.at.getTime()));
  });
}

/**
 * Creates or updates the sensitive values of a person from the import, and
 * records IMPORT audit entries with masked values. Returns the row id.
 */
export async function writeSensitiveForImport(
  tx: DbOrTx,
  audit: { created: AuditCreated; updated: AuditUpdated },
  actorUserId: string | null,
  personId: string,
  data: ImportedSensitive & { birthErasedAt?: null },
  existing: StoredSensitive | undefined,
): Promise<string> {
  if (!existing) {
    const created = await tx.personSensitive.create({
      data: { personId, ...data, createdById: actorUserId, updatedById: actorUserId },
    });
    audit.created("PersonSensitive", created.id, created, { action: "IMPORT" });
    return created.id;
  }
  const updated = await tx.personSensitive.update({
    where: { id: existing.id },
    data: { ...data, updatedById: actorUserId },
  });
  audit.updated("PersonSensitive", existing.id, { ...existing }, { ...data }, { action: "IMPORT" });
  return updated.id;
}

type AuditCreated = (
  entity: string,
  entityId: string,
  row: Record<string, unknown>,
  options?: { action?: "IMPORT" },
) => void;
type AuditUpdated = (
  entity: string,
  entityId: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  options?: { action?: "IMPORT" },
) => number;

/**
 * Does the person have a current document of this kind? Yes or no only: no
 * name, no file (Gaia checklist: « Adhésion enregistrée » when a membership
 * was asked). Not a consultation: no access log.
 */
export async function hasDocumentOfKind(
  db: DbOrTx,
  personId: string,
  kind: DocumentKind,
): Promise<boolean> {
  return (await db.document.count({ where: { personId, kind, archivedAt: null } })) > 0;
}

// ---------------------------------------------------------------------------
// B3 (ADR-092): the day it was last seen, and by whom. Never a copy, never an
// outcome. Each year is a tick of `yearlyChecks.ts`, the only caller of these.
// ---------------------------------------------------------------------------

export interface LastB3 {
  on: Date;
  byId: string | null;
}

const lastB3Of = (
  page: { b3CheckedAt: Date | null; b3CheckedById: string | null } | null,
): LastB3 | null => (page?.b3CheckedAt ? { on: page.b3CheckedAt, byId: page.b3CheckedById } : null);

/** The last known check. Not journaled: like the alerts, a date that says nothing of the record. */
export const lastB3 = async (db: DbOrTx, personId: string): Promise<LastB3 | null> =>
  lastB3Of(
    await db.personSensitive.findUnique({
      where: { personId },
      select: { b3CheckedAt: true, b3CheckedById: true },
    }),
  );

/** Locks the person and her page: one tick at a time. */
export const lockLastB3 = async (tx: Tx, personId: string): Promise<LastB3 | null> =>
  lastB3Of((await lockPerson(tx, personId)).page);

/** Writes the last check, or none. The caller holds `lockLastB3`. */
export async function writeLastB3(
  tx: Tx,
  audit: AuditRecorder,
  actorId: string,
  personId: string,
  last: LastB3 | null,
): Promise<void> {
  const data = {
    b3CheckedAt: last?.on ?? null,
    b3CheckedById: last?.byId ?? null,
    updatedById: actorId,
  };
  const before = await tx.personSensitive.findUnique({ where: { personId } });
  const after = await tx.personSensitive.upsert({
    where: { personId },
    update: data,
    create: { personId, ...data, createdById: actorId },
  });
  if (before) audit.updated("PersonSensitive", after.id, before, after);
  else audit.created("PersonSensitive", after.id, after);
}

// ---------------------------------------------------------------------------
// Alerts and greetings (step 12). Derived facts only, never displayed as such:
// an age, the date of the last B3 check (never its outcome), whether a
// parental authorisation is recorded, whose birthday falls on a day. Like
// `agesOf`, not journaled (no one views a sensitive value).
// ---------------------------------------------------------------------------

export interface AlertSensitiveFacts {
  age: number | null;
  b3CheckedAt: Date | null;
  parentalAuthorization: boolean;
}

/** Facts the alert rules need, for many people in one query. Missing ids → all unknown. */
export async function alertSensitiveFacts(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<Map<string, AlertSensitiveFacts>> {
  const result = new Map<string, AlertSensitiveFacts>(
    personIds.map((id) => [id, { age: null, b3CheckedAt: null, parentalAuthorization: false }]),
  );
  if (personIds.length === 0) return result;
  const rows = await db.personSensitive.findMany({
    where: { personId: { in: [...personIds] } },
    select: {
      personId: true,
      birthDate: true,
      b3CheckedAt: true,
      parentalAuthorization: true,
    },
  });
  for (const row of rows) {
    result.set(row.personId, {
      age: row.birthDate ? ageOn(row.birthDate, day) : null,
      b3CheckedAt: row.b3CheckedAt,
      parentalAuthorization: row.parentalAuthorization === true,
    });
  }
  return result;
}

/**
 * Ids of the people whose birthday is `day` (Paris calendar day). Someone
 * born on 29 February is celebrated on 28 February in a non-leap year. The
 * age is never returned.
 */
export async function birthdaysOn(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<string[]> {
  if (personIds.length === 0) return [];
  const month = day.getUTCMonth() + 1;
  const date = day.getUTCDate();
  const year = day.getUTCFullYear();
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const alsoLeapDay = month === 2 && date === 28 && !leap;
  const rows = await db.$queryRaw<{ person_id: string }[]>`
    SELECT person_id FROM person_sensitive
    WHERE person_id = ANY(${[...personIds]}::text[]) AND birth_date IS NOT NULL
      AND (
        (EXTRACT(MONTH FROM birth_date) = ${month} AND EXTRACT(DAY FROM birth_date) = ${date})
        OR (${alsoLeapDay} AND EXTRACT(MONTH FROM birth_date) = 2 AND EXTRACT(DAY FROM birth_date) = 29)
      )`;
  return rows.map((r) => r.person_id);
}

// ---------------------------------------------------------------------------
// GDPR purge (step 14): identifiers of the sensitive rows of a person (to
// anonymise the logs that name them) and the storage keys of her documents.
// Nothing is read beyond identifiers.
// ---------------------------------------------------------------------------

export async function sensitiveFootprint(
  db: DbOrTx,
  personId: string,
): Promise<{ rowIds: string[]; storageKeys: string[] }> {
  const [sensitive, contacts, erased, documents] = await Promise.all([
    db.personSensitive.findMany({ where: { personId }, select: { id: true } }),
    db.emergencyContact.findMany({ where: { personId }, select: { id: true } }),
    // Erased contacts have no row any more: their entries say whose they were.
    db.auditLog.findMany({
      where: {
        entity: "EmergencyContact",
        field: ERASED,
        newValue: { path: ["personId"], equals: personId },
      },
      select: { entityId: true },
    }),
    db.document.findMany({ where: { personId }, select: { id: true, storageKey: true } }),
  ]);
  return {
    rowIds: [
      ...[...sensitive, ...contacts, ...documents].map((r) => r.id),
      ...erased.flatMap((e) => e.entityId ?? []),
    ],
    storageKeys: documents.map((d) => d.storageKey),
  };
}

// ---------------------------------------------------------------------------
// Erasure of the address, the birth and the people to notify once the NIVOL is
// added (ADR-084, ADR-093; rules in erasure.ts). OFF by default. `eraseIfReady` is the only code able to erase,
// and only for somebody who carries the mark, set by `markForErasure` alone.
// Locks, always in this order: person, `person_sensitive`, dossiers by id.
// ---------------------------------------------------------------------------

/**
 * What the « Ajouter le NIVOL » screen must announce: only what is held today,
 * and will go. `UNREADABLE`: a birth cannot be read, nothing goes until somebody
 * has looked. Says nothing of the values.
 */
export async function erasureAnnouncement(
  db: DbOrTx,
  personId: string,
  now: Date = new Date(),
): Promise<ErasureAnnouncement> {
  if ((await automationSettings(db)).sensitiveErasure !== "ON") return "NONE";
  return toAnnounce(db, personId, now);
}

async function toAnnounce(db: DbOrTx, personId: string, now: Date): Promise<ErasureAnnouncement> {
  const facts = await held(db, personId);
  const parentInvolved = await parentKnown(db, personId, facts.page);
  const plan = erasurePlan({ ...facts, ...READY, parentInvolved }, toParisDay(now));
  if (plan.waits) return plan.waits === "BIRTH_UNKNOWN" ? "BIRTH_UNKNOWN" : "UNREADABLE";
  return announcementOf({
    address: facts.address,
    birth: plan.birth && facts.birth,
    contacts: plan.contacts && facts.contacts,
  });
}

const READY = {
  enabled: true,
  hasNivol: true,
  openCandidacy: false,
  dossierInProgress: false,
  attestation: "NONE",
} as const;

/**
 * What her page and her dossiers hold today, without a lock. With `ids`, only
 * these dossiers count for `address`, `birth` and `contacts`; every known birth still counts.
 */
async function held(db: DbOrTx, personId: string, ids: readonly string[] | null = null) {
  const page = await db.personSensitive.findUnique({ where: { personId } });
  return holdingsWith(
    page,
    await hasContacts(db, personId),
    await dossierHoldings(db, personId, ids),
    ids,
  );
}

/**
 * Did a parent authorise or sign something, for somebody whose birth was never
 * erased? On the page, a scan among her documents (even archived), or a signature
 * on any of her dossiers.
 */
async function parentKnown(
  db: DbOrTx,
  personId: string,
  page: PersonSensitive | null,
): Promise<boolean> {
  if (page?.birthErasedAt) return false;
  return (
    authorisedOnPage(page) ||
    (await db.document.count({ where: { personId, kind: "PARENTAL_AUTH" } })) > 0 ||
    (await parentSigned(db, personId))
  );
}

const authorisedOnPage = (page: PersonSensitive | null) =>
  page?.parentalAuthorization === true || Boolean(page?.parentalAuthorizationDate);

function holdingsWith(
  page: PersonSensitive | null,
  contactsOnPage: boolean,
  dossiers: DossierHoldings,
  ids: readonly string[] | null,
) {
  const onPage = (fields: readonly (keyof NonNullable<typeof page>)[]) =>
    ids === null && fields.some((f) => (page?.[f] ?? null) !== null);
  const places: HeldPlaces = {
    page: {
      address: onPage(ADDRESS_FIELDS),
      birth: onPage(BIRTH_FIELDS),
      contacts: ids === null && contactsOnPage,
    },
    dossiers: { address: dossiers.address, birth: dossiers.birth, contacts: dossiers.contacts },
  };
  return {
    page,
    places,
    births: [...dossiers.births, ...(page?.birthDate ? [page.birthDate] : [])],
    unreadable: dossiers.unreadable,
    unreadableDraft: dossiers.unreadableDraft,
    address: places.page.address || places.dossiers.address,
    birth: places.page.birth || places.dossiers.birth,
    contacts: places.page.contacts || places.dossiers.contacts,
  };
}

/**
 * What a mark covers. Null: everything of the person. A list: only these
 * dossiers. The mark of an abandoned application carries the very instant of its
 * closure, and covers what **it** brought: she may have been a volunteer long
 * before the setting was ON, her page and her older dossiers belong to the
 * command. Any other mark covers everything, unless an application is open or
 * was closed since: a version that did not know the mark may have gone through
 * it (rollback). Then it covers nothing. In doubt, less, never more.
 */
async function markScope(db: DbOrTx, personId: string, mark: Date): Promise<string[] | null> {
  const abandoned = await abandonedAt(db, personId, mark);
  if (abandoned) return dossiersBroughtBy(db, personId, { from: abandoned.createdAt, to: mark });
  return (await appliedSince(db, personId, mark)) ? [] : null;
}

/** The same rule, from her applications: null for everything. */
function coveredBy(
  mark: Date,
  applications: readonly { stage: CandidacyStage; createdAt: Date; closedAt: Date | null }[],
): { from: Date; to: Date } | "NOTHING" | null {
  const abandoned = applications.find(
    (c) => c.stage === "ABANDONED" && c.closedAt?.getTime() === mark.getTime(),
  );
  if (abandoned) return { from: abandoned.createdAt, to: mark };
  return applications.some((c) => c.closedAt === null || c.closedAt > mark) ? "NOTHING" : null;
}

/** Is an application open, or was one closed after this mark? */
const appliedSince = async (db: DbOrTx, personId: string, mark: Date) =>
  (await db.candidacy.count({
    where: { personId, OR: [{ closedAt: null }, { closedAt: { gt: mark } }] },
  })) > 0;

/** The abandoned application this mark belongs to, if any. */
const abandonedAt = (db: DbOrTx, personId: string, mark: Date) =>
  db.candidacy.findFirst({
    where: { personId, stage: "ABANDONED", closedAt: mark },
    select: { createdAt: true },
  });

/**
 * Before a NIVOL is added: refuses when the screen announced something else
 * (setting changed, or minority). While the setting is ON, the setting, the
 * person and her page stay locked until the end of the transaction.
 */
export async function checkAnnounced(
  tx: Tx,
  personId: string,
  announced: ErasureAnnouncement,
  now: Date,
  setting: ErasureSwitch,
): Promise<void> {
  if (setting.on) await lockPerson(tx, personId);
  if ((setting.on ? await toAnnounce(tx, personId, now) : "NONE") !== announced) {
    throw new DomainError("STALE_CANDIDACY", "Le réglage a changé. Recharge la page.");
  }
}

/** `overdueErasures` for one person. */
export async function erasureOverdue(
  db: DbOrTx,
  personId: string,
  now: Date = new Date(),
  storage?: StorageService,
): Promise<OverdueErasure | null> {
  return (await overdueErasures(db, [personId], now, storage)).get(personId) ?? null;
}

/**
 * For whom among these people is an erasure late, and why? **The only answer to
 * that question**: Gaia block, « Classer », alerts. Nobody when the setting is
 * OFF (no sensitive table is read); absent without a mark, when nothing is left,
 * or for a minor whose birth and contacts only wait for her 18 years. As many queries for
 * one person as for hundreds; the file of an attestation is read only when
 * nothing else is missing. Writes nothing and decides nothing: `eraseIfReady`
 * does, from its own reads.
 */
export async function overdueErasures(
  db: DbOrTx,
  personIds: readonly string[],
  now: Date,
  storage?: StorageService,
): Promise<Map<string, OverdueErasure>> {
  const result = new Map<string, OverdueErasure>();
  if (personIds.length === 0) return result;
  if ((await automationSettings(db)).sensitiveErasure !== "ON") return result;
  const pages = await db.personSensitive.findMany({
    where: { personId: { in: [...personIds] }, erasureDueAt: { not: null } },
  });
  if (pages.length === 0) return result;
  const ids = pages.map((p) => p.personId);
  const day = toParisDay(now);
  const factsOf = await erasureFacts(db, ids, now);
  // The daily task tries again (`DAILY_JOB`). As long as none has run, nothing is late.
  const lastRun = await db.jobRun.findFirst({
    where: { job: "daily", status: "DONE", day: { lte: day } },
    orderBy: { day: "desc" },
    select: { day: true },
  });
  const possible = await possibleSince(db, ids);

  for (const page of pages) {
    const { personId, erasureDueAt: mark } = page;
    if (!mark) continue;
    const { scope, known, recorded, facts } = factsOf(page, mark);
    const plan = erasurePlan(facts, day);
    // What nobody can read may be an address or a birth, wherever it is.
    const unreadable = plan.waits === "UNREADABLE" && scope?.length !== 0;
    const owed = {
      address: known.address || unreadable,
      birth: (known.birth && plan.keepUntil === null) || unreadable,
      contacts: (known.contacts && plan.keepUntil === null) || unreadable,
    };
    if (!owed.address && !owed.birth && !owed.contacts) continue;
    const because = (reason: OverdueErasure["reason"], what = owed) =>
      result.set(personId, {
        reason,
        unreadableDraft: unreadable && known.unreadableDraft,
        ...what,
      });
    if (plan.waits) {
      because(plan.waits);
      continue;
    }
    if (
      facts.attestation === "FILED" &&
      !(await attestationFile(() => storage ?? getStorage(), recorded))
    ) {
      because("ATTESTATION_FILE");
      continue;
    }
    // A birth due since the last task (18th birthday) is not late yet.
    const late =
      lastRun && toParisDay(possible.get(personId) ?? mark) < lastRun.day
        ? lateSince(owed, erasurePlan(facts, lastRun.day))
        : null;
    if (late && (late.address || late.birth || late.contacts)) because("LATE", late);
    else because("READY");
  }
  return result;
}

export type Erasable = Record<"address" | "birth" | "contacts", boolean>;
/** Where it is: on her page, in her online dossiers. */
export type HeldPlaces = Record<"page" | "dossiers", Erasable>;

/** What is owed today and could already go on the day of `then`. */
const lateSince = (owed: Erasable, then: Erasable): Erasable => ({
  address: owed.address,
  birth: owed.birth && then.birth,
  contacts: owed.contacts && then.contacts,
});

/** What `factsWithoutLock` says, for many people, in ten queries whatever their number. */
async function erasureFacts(db: DbOrTx, ids: readonly string[], now: Date) {
  const persons = await db.person.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, nivol: true },
  });
  const nivols = new Map(persons.map((p) => [p.id, p.nivol]));
  const candidacies = Map.groupBy(
    await db.candidacy.findMany({
      where: { personId: { in: [...ids] } },
      select: { personId: true, stage: true, createdAt: true, closedAt: true },
    }),
    (c) => c.personId,
  );
  const dossiers = await dossierFacts(db, ids, now);
  const scans = await db.document.findMany({
    where: { personId: { in: [...ids] }, kind: "PARENTAL_AUTH" },
    select: { personId: true },
  });
  const scanned = new Set(scans.map((d) => d.personId));
  const toNotify = await db.emergencyContact.findMany({
    where: { personId: { in: [...ids] } },
    distinct: ["personId"],
    select: { personId: true },
  });
  const withContacts = new Set(toNotify.map((c) => c.personId));
  const trail = Map.groupBy(
    await db.auditLog.findMany({
      where: {
        entityId: { in: [...ids] },
        OR: [
          { entity: "Person", field: "nivol" },
          { entity: "SensitiveErasure", field: ERASED },
        ],
      },
      orderBy: { at: "asc" },
      select: { entityId: true, entity: true, at: true, newValue: true },
    }),
    (e) => e.entityId,
  );

  return (page: PersonSensitive, mark: Date) => {
    const nivol = nivols.get(page.personId) ?? null;
    const applications = candidacies.get(page.personId) ?? [];
    const entries = trail.get(page.personId) ?? [];
    const dossier = dossiers(page.personId);

    const covered = coveredBy(mark, applications);
    const scope = covered && (covered === "NOTHING" ? [] : dossier.broughtBy(covered));
    const known = holdingsWith(
      page,
      withContacts.has(page.personId),
      dossier.holdings(scope),
      scope,
    );
    const birthErased =
      dossier.withoutBirth &&
      (page.birthErasedAt !== null ||
        entries.some((e) => e.entity === "SensitiveErasure" && namesBirth(e.newValue)));

    const added = entries.filter((e) => e.entity === "Person" && e.newValue !== null);
    const finished = applications
      .flatMap((c) => (c.stage === "DONE" && c.closedAt ? [c.closedAt] : []))
      .reduce<Date | null>((last, d) => (last && last >= d ? last : d), null);
    let recorded = nivol ? dossier.attestations(nivol, added.at(-1)?.at ?? finished) : [];
    if (nivol && recorded.length === 0 && birthErased)
      recorded = dossier.attestations(null, added[0]?.at ?? finished);

    const facts: ErasureFacts = {
      births: known.births,
      unreadable: known.unreadable,
      // The rule of `parentKnown`.
      parentInvolved:
        page.birthErasedAt === null &&
        (authorisedOnPage(page) || scanned.has(page.personId) || dossier.parentSigned),
      enabled: true,
      hasNivol: nivol !== null,
      openCandidacy: applications.some((c) => c.closedAt === null),
      dossierInProgress: dossier.inProgress,
      attestation: attestationStatusOf(
        dossier.complete !== null && (!scope || scope.includes(dossier.complete.id)),
        recorded[0] ?? null,
        (known.births.length > 0 || known.unreadable) && dossier.withoutBirth && !birthErased,
      ),
    };
    return { scope, known, recorded, facts };
  };
}

/**
 * The facts `eraseIfReady` decides on, read without a lock and as if the setting
 * were ON. `filed`: the attestation read back, when the caller already did.
 */
async function factsWithoutLock(
  db: DbOrTx,
  personId: string,
  scope: string[] | null,
  now: Date,
  filed: FiledAttestation | null = null,
) {
  const known = await held(db, personId, scope);
  const { nivol } = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  const recorded = nivol === null ? [] : await countedAttestations(db, personId, nivol);
  const readBack = recorded.find((r) => sameAttestation(r, filed)) ?? null;
  const facts: ErasureFacts = {
    births: known.births,
    unreadable: known.unreadable,
    parentInvolved: await parentKnown(db, personId, known.page),
    enabled: true,
    hasNivol: nivol !== null,
    openCandidacy: (await db.candidacy.count({ where: { personId, closedAt: null } })) > 0,
    dossierInProgress: await dossierInProgress(db, personId, now),
    attestation: await attestationStatus(
      db,
      personId,
      scope,
      readBack ?? recorded[0] ?? null,
      known,
    ),
  };
  return { known, recorded, readBack, facts };
}

const sameAttestation = (a: FiledAttestation, b: FiledAttestation | null) =>
  a.documentId === b?.documentId && a.sha256 === b.sha256;

/** Everybody who carries a mark, the oldest first: the daily retry, and the old marks. */
export async function markedOldestFirst(db: DbOrTx): Promise<string[]> {
  const rows = await db.personSensitive.findMany({
    where: { erasureDueAt: { not: null } },
    orderBy: [{ erasureDueAt: "asc" }, { personId: "asc" }],
    select: { personId: true },
  });
  return rows.map((r) => r.personId);
}

/**
 * Does the mark date from before an application that a version without marks may
 * have handled (rollback)? It covers nothing any more. The mark of an abandoned
 * application is a normal one, whatever came after.
 */
export async function hasOldMark(db: DbOrTx, personId: string): Promise<boolean> {
  const page = await db.personSensitive.findUnique({
    where: { personId },
    select: { erasureDueAt: true },
  });
  const mark = page?.erasureDueAt;
  if (!mark || (await abandonedAt(db, personId, mark))) return false;
  return appliedSince(db, personId, mark);
}

/** What the command would do with somebody already here. Says why, never a value. */
export type ErasureForecast =
  | { status: "EMPTY" }
  /** Never touched by the command, not even her address. */
  | { status: "MINOR" }
  /** No birth date anywhere: nothing says her age. Never touched either, whoever she is. */
  | { status: "BIRTH_UNKNOWN" }
  | { status: "WAITING"; reason: WaitReason | "ATTESTATION_FILE" }
  | {
      status: "READY";
      address: boolean;
      birth: boolean;
      contacts: boolean;
      places: HeldPlaces;
      /** No complete online dossier: no attestation to file. */
      onPaper: boolean;
    };

/**
 * What a whole erasure would do, whatever the setting and the mark. Writes
 * nothing, and decides nothing: `eraseIfReady` reads everything again. `filed`
 * is what `attestationFiled` read back.
 */
export async function erasureForecast(
  db: DbOrTx,
  personId: string,
  filed: FiledAttestation | null,
  now: Date,
): Promise<ErasureForecast> {
  const { known, readBack, facts } = await factsWithoutLock(db, personId, null, now, filed);
  if (!known.address && !known.birth && !known.contacts && !known.unreadable)
    return { status: "EMPTY" };
  const plan = erasurePlan(facts, toParisDay(now));
  if (plan.keepUntil) return { status: "MINOR" };
  if (known.births.length === 0 && !known.unreadable && !erasedAsAdult(known, facts))
    return { status: "BIRTH_UNKNOWN" };
  if (plan.waits) return { status: "WAITING", reason: plan.waits };
  if (facts.attestation === "FILED" && !readBack)
    return { status: "WAITING", reason: "ATTESTATION_FILE" };
  return {
    status: "READY",
    address: known.address,
    birth: known.birth,
    contacts: known.contacts,
    places: known.places,
    onPaper: facts.attestation === "NONE",
  };
}

/**
 * Was she erased as an adult already? An erased birth was an adult's: what is left
 * can go (`--births-only`, or the version that left the people to notify, ADR-093).
 * Without one, an erasure that is over (no mark left), no address and no trace of
 * a parent say the same.
 */
function erasedAsAdult(
  known: Awaited<ReturnType<typeof held>>,
  { parentInvolved }: ErasureFacts,
): boolean {
  const { page, address, birth } = known;
  if (birth || !page) return false;
  if (page.birthErasedAt) return true;
  return !address && page.addressErasedAt !== null && page.erasureDueAt === null && !parentInvolved;
}

/** Name of the audit entry of an erasure that covers the whole person. */
const ERASED = "erased";

/**
 * Was the birth that the attestation needs erased from the latest complete
 * dossier? The date of erasure on the page goes when a birth is written there
 * again (an import, a wrong date): the audit remembers. A dossier that never had
 * a birth is not concerned.
 */
export async function attestationBirthErased(db: DbOrTx, personId: string): Promise<boolean> {
  if (!(await completeWithoutBirth(db, personId))) return false;
  if ((await erasureDates(db, personId)).birth) return true;
  const entries = await db.auditLog.findMany({
    where: { entity: "SensitiveErasure", entityId: personId, field: ERASED },
    select: { newValue: true },
  });
  return entries.some((e) => namesBirth(e.newValue));
}

const namesBirth = (erased: Prisma.JsonValue) =>
  Array.isArray(erased) && erased.includes("naissance");

/**
 * A birth is known somewhere, was never erased, and the attestation would have
 * none: never the only proof left.
 */
export async function attestationLacksBirth(db: DbOrTx, personId: string): Promise<boolean> {
  return lacksBirth(db, personId, await held(db, personId));
}

const lacksBirth = async (
  db: DbOrTx,
  personId: string,
  known: { births: readonly Date[]; unreadable: boolean },
) =>
  (known.births.length > 0 || known.unreadable) &&
  (await completeWithoutBirth(db, personId)) &&
  !(await attestationBirthErased(db, personId));

/**
 * The attestations that prove this person, the best first: those of her NIVOL,
 * or, once her birth is erased, those that keep an older number (they are never
 * made again).
 */
export async function countedAttestations(
  db: DbOrTx,
  personId: string,
  nivol: string,
): Promise<RecordedAttestation[]> {
  const current = await recordedAttestations(db, personId, nivol);
  if (current.length > 0 || !(await attestationBirthErased(db, personId))) return current;
  return recordedAttestations(db, personId, null);
}

/** `filed`: the attestation that counts, null when there is none (or its file was not read back). */
async function attestationStatus(
  db: DbOrTx,
  personId: string,
  scope: readonly string[] | null,
  filed: RecordedAttestation | null,
  known: { births: readonly Date[]; unreadable: boolean },
): Promise<ErasureFacts["attestation"]> {
  const dossier = await latestComplete(db, personId);
  const covered = dossier !== null && (!scope || scope.includes(dossier.id));
  return attestationStatusOf(
    covered,
    filed,
    covered && !filed?.byHand && (await lacksBirth(db, personId, known)),
  );
}

function attestationStatusOf(
  covered: boolean,
  filed: RecordedAttestation | null,
  noBirth: boolean,
): ErasureFacts["attestation"] {
  if (!covered) return "NONE";
  if (filed?.byHand) return "FILED";
  if (noBirth) return "NO_BIRTH";
  return filed ? "FILED" : "PENDING";
}

/** Is somebody to notify noted on her page? Never who. */
export const hasContacts = async (db: DbOrTx, personId: string): Promise<boolean> =>
  (await db.emergencyContact.count({ where: { personId } })) > 0;

/** When the address, the birth and the people to notify were erased (never the values). */
export async function erasureDates(
  db: DbOrTx,
  personId: string,
): Promise<{ address: Date | null; birth: Date | null; contacts: Date | null }> {
  const page = await db.personSensitive.findUnique({
    where: { personId },
    select: { addressErasedAt: true, birthErasedAt: true, contactsErasedAt: true },
  });
  return {
    address: page?.addressErasedAt ?? null,
    birth: page?.birthErasedAt ?? null,
    contacts: page?.contactsErasedAt ?? null,
  };
}

/**
 * Is she known to be a minor? One birth still held that says so is enough. An
 * erased birth was an adult's. Null: nothing says anything.
 */
export async function knownMinor(db: DbOrTx, personId: string, day: Date): Promise<boolean | null> {
  const youngest = youngestBirth((await held(db, personId)).births);
  if (youngest) return isMinorOn(youngest, day);
  return (await erasureDates(db, personId)).birth ? false : null;
}

/**
 * Locks the person, then her sensitive row. Everything added to her (an
 * application, a dossier, a link) needs the person's row: it waits.
 */
export async function lockPerson(tx: Tx, personId: string) {
  const [person] = await tx.$queryRaw<{ nivol: string | null }[]>`
    SELECT nivol FROM persons WHERE id = ${personId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM person_sensitive WHERE person_id = ${personId} FOR UPDATE`;
  const page = await tx.personSensitive.findUnique({ where: { personId } });
  return { person: person ?? null, page };
}

/**
 * Marks a person: an erasure of everything is owed. Does nothing while the
 * setting is OFF, or when that mark is already there (its first date stays); it
 * replaces a mark that covers less (`markScope`). Call it only where the
 * rules say so: a NIVOL added, a minor's birth imported, and the command.
 */
export async function markForErasure(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  now: Date,
  setting?: ErasureSwitch,
): Promise<void> {
  if (!(setting ?? (await erasureSwitch(tx))).on) return;
  const { page } = await lockPerson(tx, personId);
  if (page?.erasureDueAt && !(await markScope(tx, personId, page.erasureDueAt))) return;
  await setMark(tx, audit, personId, page, now);
}

/**
 * The import wrote a minor's birth on the page: marks her through
 * `markForErasure`. That mark covers everything, so somebody who was already
 * there is left alone when a dossier that no mark covers still holds something:
 * it belongs to the command.
 */
export async function markImported(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  now: Date,
): Promise<void> {
  const { page } = await lockPerson(tx, personId);
  const mark = page?.erasureDueAt;
  const covered = (mark && (await markScope(tx, personId, mark))) ?? [];
  if (await otherDossiersHold(tx, personId, covered)) return;
  await markForErasure(tx, audit, personId, now);
}

type Page = Awaited<ReturnType<typeof lockPerson>>["page"];
async function setMark(tx: Tx, audit: AuditRecorder, personId: string, page: Page, at: Date) {
  if (!page) {
    const created = await tx.personSensitive.create({ data: { personId, erasureDueAt: at } });
    audit.created("PersonSensitive", created.id, created);
    return;
  }
  await tx.personSensitive.update({ where: { id: page.id }, data: { erasureDueAt: at } });
  audit.updated("PersonSensitive", page.id, page, { erasureDueAt: at });
}

/**
 * Marks what an abandoned application brought, and only that (`markScope`):
 * nothing when it brought no address, no birth and no person to notify, nor without an earlier
 * finished application (her NIVOL may have been given under this one, while the
 * setting was OFF). It replaces an older mark, unless that one belongs to another
 * abandoned application. `closedAt` must be the closure written on the application.
 */
export async function markAbandoned(
  tx: Tx,
  audit: AuditRecorder,
  application: { personId: string; createdAt: Date },
  closedAt: Date,
): Promise<void> {
  if (!(await erasureSwitch(tx)).on) return;
  const { personId, createdAt: from } = application;
  const { person, page } = await lockPerson(tx, personId);
  if (!person?.nivol) return;
  const earlier = { personId, stage: "DONE", closedAt: { lte: from } } as const;
  if ((await tx.candidacy.count({ where: earlier })) === 0) return;
  if (page?.erasureDueAt && (await abandonedAt(tx, personId, page.erasureDueAt))) return;
  if ((await dossiersBroughtBy(tx, personId, { from, to: closedAt })).length === 0) return;
  await setMark(tx, audit, personId, page, closedAt);
}

/** An abandoned application is taken up again: its own mark goes, whatever the setting. */
export async function unmarkAbandoned(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  closedAt: Date,
): Promise<void> {
  const page = await tx.personSensitive.findUnique({
    where: { personId },
    select: { erasureDueAt: true },
  });
  if (page?.erasureDueAt?.getTime() === closedAt.getTime())
    await unmarkErasure(tx, audit, personId);
}

/** Removes the mark (integration undone), whatever the setting. What is erased stays erased. */
export async function unmarkErasure(tx: Tx, audit: AuditRecorder, personId: string): Promise<void> {
  const { page } = await lockPerson(tx, personId);
  if (!page?.erasureDueAt) return;
  await tx.personSensitive.update({ where: { id: page.id }, data: { erasureDueAt: null } });
  audit.updated("PersonSensitive", page.id, page, { erasureDueAt: null });
}

export type ErasureOutcome =
  /** Nobody asked for it: no mark. */
  | { status: "UNMARKED" }
  /** Marked, not ready: nothing was written. */
  | { status: "WAITING"; reason: WaitReason }
  /**
   * Ready. `address`, `birth` and `contacts` say what was erased by **this** call.
   * `keepUntil`: a minor, her birth, her contacts and the mark stay until that day. It gives
   * the birth date away: never log it nor print it.
   */
  | {
      status: "DONE";
      address: boolean;
      birth: boolean;
      contacts: boolean;
      keepUntil: Date | null;
    };

/**
 * Erases the address, the birth and the people to notify of a person, on her
 * page and in every dossier,
 * if and only if the setting is ON, she is marked and everything is ready
 * (`erasurePlan`). Otherwise writes nothing. Everything it decides on is read
 * again here, under its locks. In doubt it keeps the data and waits. `filed` is
 * what `attestationFiled` read back. The mark of an abandoned application covers
 * only the dossiers it brought (`markScope`).
 *
 * `birthOnly`, for the command alone: under the same conditions, only the birth goes.
 * What is still owed stays owed: `mark`, the one she had before the command, is put back.
 *
 * Final: only a backup gives the values back.
 */
export async function eraseIfReady(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  filed: FiledAttestation | null,
  now: Date,
  setting?: ErasureSwitch,
  birthOnly?: { mark: Date | null },
): Promise<ErasureOutcome> {
  if (!(setting ?? (await erasureSwitch(tx))).on) return { status: "WAITING", reason: "OFF" };
  const { person, page } = await lockPerson(tx, personId);
  if (!person || !page?.erasureDueAt) return { status: "UNMARKED" };

  const scope = await markScope(tx, personId, page.erasureDueAt);
  const openCandidacy = (await tx.candidacy.count({ where: { personId, closedAt: null } })) > 0;
  const dossiers = (await dossierInProgress(tx, personId, now))
    ? { inProgress: true, births: [], unreadable: false }
    : await lockDossiersForErasure(tx, personId);
  const births = [...dossiers.births];
  if (page.birthDate) births.push(page.birthDate);
  const plan = erasurePlan(
    {
      enabled: true,
      hasNivol: person.nivol !== null,
      openCandidacy,
      dossierInProgress: dossiers.inProgress,
      attestation: await attestationStatus(
        tx,
        personId,
        scope,
        await stillFiled(tx, personId, person.nivol, filed),
        { births, unreadable: dossiers.unreadable },
      ),
      births,
      unreadable: dossiers.unreadable,
      parentInvolved: await parentKnown(tx, personId, page),
    },
    toParisDay(now),
  );
  if (plan.waits) return { status: "WAITING", reason: plan.waits };

  const inDossiers = async (what: Parameters<typeof eraseDossierAnswers>[2]) =>
    (await eraseDossierAnswers(tx, personId, what, scope)) > 0;
  const fromDossiers = {
    address: !birthOnly && (await inDossiers({ address: true })),
    birth: plan.birth && (await inDossiers({ birth: true })),
    contacts: !birthOnly && plan.contacts && (await inDossiers({ contacts: true })),
  };
  const onPage = (fields: readonly (keyof typeof page)[]) =>
    scope === null && fields.some((f) => page[f] !== null);
  const address = !birthOnly && (fromDossiers.address || onPage(ADDRESS_FIELDS));
  const birth = plan.birth && (fromDossiers.birth || onPage(BIRTH_FIELDS));
  const fromPage =
    !birthOnly && plan.contacts && !scope && (await eraseContacts(tx, audit, personId));
  const contacts = fromDossiers.contacts || fromPage;

  const changes: Prisma.PersonSensitiveUncheckedUpdateInput = {};
  // An abandoned application: her page is not concerned, not even its dates.
  if (address && !scope) {
    for (const field of ADDRESS_FIELDS) changes[field] = null;
    changes.addressErasedAt = now;
  }
  if (birth && !scope) {
    for (const field of BIRTH_FIELDS) changes[field] = null;
    changes.birthErasedAt = now;
  }
  if (contacts && !scope) changes.contactsErasedAt = now;
  // A minor: her page holds the date, and never says that it was erased.
  const copied = plan.birth || scope || page.birthDate ? null : youngestBirth(births);
  if (plan.birth) {
    changes.erasureDueAt = birthOnly?.mark ?? null;
    if (birthOnly?.mark && birthOnly.mark.getTime() !== page.erasureDueAt.getTime())
      audit.updated("PersonSensitive", page.id, page, { erasureDueAt: birthOnly.mark });
  } else if (!scope) {
    if (copied) {
      changes.birthDate = copied;
      audit.updated("PersonSensitive", page.id, page, { birthDate: copied });
    }
    if (page.birthErasedAt) {
      changes.birthErasedAt = null;
      audit.updated("PersonSensitive", page.id, page, { birthErasedAt: null });
    }
  }
  if (Object.keys(changes).length > 0) {
    await tx.personSensitive.update({ where: { id: page.id }, data: changes });
  }
  if (address || birth || contacts) {
    audit.log({
      action: "UPDATE",
      entity: "SensitiveErasure",
      entityId: personId,
      // The latest complete dossier may be one of them: its attestation is filed.
      field:
        scope && !scope.includes((await latestComplete(tx, personId))?.id ?? "")
          ? "erasedAbandoned"
          : ERASED,
      newValue: [
        ...(address ? ["adresse"] : []),
        ...(birth ? ["naissance"] : []),
        ...(contacts ? ["personnes à prévenir"] : []),
      ],
    });
  } else if (plan.birth) {
    audit.updated("PersonSensitive", page.id, page, { erasureDueAt: null });
  } else if (copied) {
    // Says that the birth just written comes from here, not from somebody (`sensitiveChangedSince`).
    audit.log({
      action: "UPDATE",
      entity: "SensitiveErasure",
      entityId: personId,
      field: "copied",
      newValue: ["naissance"],
    });
  }
  return { status: "DONE", address, birth, contacts, keepUntil: plan.keepUntil };
}

/**
 * Deletes the people to notify of the page. One entry each, without a value: a
 * purge must still find the older entries about them (`sensitiveFootprint`).
 */
async function eraseContacts(tx: Tx, audit: AuditRecorder, personId: string): Promise<boolean> {
  const rows = await tx.emergencyContact.findMany({ where: { personId }, select: { id: true } });
  await tx.emergencyContact.deleteMany({ where: { personId } });
  for (const { id } of rows)
    audit.log({
      action: "UPDATE",
      entity: "EmergencyContact",
      entityId: id,
      field: ERASED,
      newValue: { personId },
    });
  return rows.length > 0;
}

/** `filed` was read before the locks: the same document must still count. */
async function stillFiled(
  tx: Tx,
  personId: string,
  nivol: string | null,
  filed: FiledAttestation | null,
): Promise<RecordedAttestation | null> {
  if (!nivol || !filed) return null;
  const recorded = await countedAttestations(tx, personId, nivol);
  return recorded.find((r) => sameAttestation(r, filed)) ?? null;
}

/**
 * Writes an address and a birth typed again after an undone integration: on the
 * page and in the latest complete dossier, and removes both dates of erasure.
 * The caller authorised it and checked the values.
 */
export async function enterAgain(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  input: AddressAndBirth,
): Promise<void> {
  const { page } = await lockPerson(tx, personId);
  const values = { ...input, addressErasedAt: null, birthErasedAt: null };
  if (page) {
    const after = await tx.personSensitive.update({ where: { id: page.id }, data: values });
    audit.updated("PersonSensitive", page.id, page, after);
  } else {
    const created = await tx.personSensitive.create({ data: { personId, ...values } });
    audit.created("PersonSensitive", created.id, created);
  }
  const dossierId = await enterDossierAnswers(tx, personId, input);
  if (dossierId) {
    audit.log({
      action: "UPDATE",
      entity: "DossierSubmission",
      entityId: dossierId,
      field: "enteredAgain",
      newValue: ["adresse", "naissance"],
    });
  }
}

/**
 * Since when an erasure has been possible, at the latest: the mark, the setting,
 * the end of her applications, dossiers and links, the attestation. A little too
 * late rather than too early: the alert waits for one more daily task.
 */
async function possibleSince(db: DbOrTx, ids: readonly string[]): Promise<Map<string, Date>> {
  const [key] = AUTOMATION_KEYS.sensitiveErasure;
  const rows = await db.$queryRaw<{ id: string; since: Date }[]>`
    SELECT p.person_id AS id, greatest(
      p.erasure_due_at,
      (SELECT updated_at FROM settings WHERE key = ${key}),
      (SELECT max(closed_at) FROM candidacies WHERE person_id = p.person_id),
      (SELECT max(updated_at) FROM dossier_submissions WHERE person_id = p.person_id),
      (SELECT max(least(used_at, revoked_at, expires_at)) FROM dossier_links
        WHERE person_id = p.person_id
        AND (used_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at <= now())),
      (SELECT max(created_at) FROM documents WHERE person_id = p.person_id AND kind = 'APTITUDE')
    ) AS since
    FROM person_sensitive p
    WHERE p.person_id = ANY(${[...ids]}::text[]) AND p.erasure_due_at IS NOT NULL`;
  return new Map(rows.map((r) => [r.id, r.since]));
}

/** ON, marked for everything she has, and still a minor: her birth goes at 18, by itself. */
export async function birthWaitsForMajority(
  db: DbOrTx,
  personId: string,
  now: Date,
): Promise<boolean> {
  if ((await automationSettings(db)).sensitiveErasure !== "ON") return false;
  const page = await db.personSensitive.findUnique({
    where: { personId },
    select: { erasureDueAt: true },
  });
  if (!page?.erasureDueAt || (await markScope(db, personId, page.erasureDueAt))) return false;
  return (await knownMinor(db, personId, toParisDay(now))) === true;
}
