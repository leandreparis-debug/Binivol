import { Prisma } from "@/generated/prisma/client";
import { adultBornOnOrBefore, ageOn, isMinorOn } from "@/lib/age";
import { toParisDay } from "@/lib/dates";
import { withAudit, type AuditRecorder } from "./audit";
import type { ErasureAnnouncement } from "@/lib/candidacyForms";
import { automationSettings, sensitiveErasureOn } from "./automationSettings";
import type { DbOrTx, Tx } from "./db";
import { inTransaction } from "./db";
import {
  completeWithoutBirth,
  dossierHoldings,
  dossierInProgress,
  enterDossierAnswers,
  eraseDossierAnswers,
  latestComplete,
  lockDossiersForErasure,
  recordedAttestation,
  type FiledAttestation,
} from "./dossier/store";
import {
  ADDRESS_FIELDS,
  BIRTH_FIELDS,
  erasurePlan,
  youngestBirth,
  type AddressAndBirth,
  type WaitReason,
} from "./erasure";
import { DomainError } from "./errors";
import type { Civility, DocumentCopy, DocumentKind } from "@/generated/prisma/enums";
import { authorize, can, canSome, ForbiddenError } from "./policy/can";
import { b3Due } from "./statusRules";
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
  b3CheckedAt: Date | null;
  b3Status: string | null;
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
      b3CheckedAt: sensitive?.b3CheckedAt ?? null,
      // The outcome FLAGGED needs `b3.manage`; without it, only the date of the check is given.
      b3Status:
        sensitive?.b3Status === "FLAGGED" && !can(actor, "b3.manage", { person: facts }).allowed
          ? null
          : (sensitive?.b3Status ?? null),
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
 * for somebody without a valid NIVOL (`noNivol`, a condition on `p`). It says
 * who, never the values.
 */
export function sensitiveProblemSql(day: Date, noNivol: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM person_sensitive s
      WHERE s.person_id = p.id AND s.birth_date > ${adultBornOnOrBefore(day)}::date
        AND s.parental_authorization IS NOT TRUE
    )
    OR (${noNivol} AND NOT EXISTS (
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
  birthDate: Date | null;
  b3CheckedAt?: Date | null;
  parentalAuthorization?: boolean | null;
  parentalAuthorizationDate?: Date | null;
};

/** Current sensitive values of people, for the import's comparison. */
export async function loadSensitiveForImport(
  tx: DbOrTx,
  personIds: string[],
): Promise<Map<string, ImportedSensitive & { id: string }>> {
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
    },
  });
  return new Map(rows.map(({ personId, ...rest }) => [personId, rest]));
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
  data: ImportedSensitive,
  existing: (ImportedSensitive & { id: string }) | undefined,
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
// B3 (step 11): the date, the outcome and who checked. Never a copy.
// ---------------------------------------------------------------------------

/**
 * Records a B3 check (`b3.manage`): date, outcome (`CLEAR` or
 * `FLAGGED`), who checked. **No copy of the record is ever stored**
 * (ADR-054). One check per civil year. The audit masks the outcome; a
 * separate entry « b3Check » (date only) feeds the timeline.
 */
export async function recordB3Check(
  db: DbOrTx,
  actor: Actor,
  input: { personId: string; checkedAt: Date; status: "CLEAR" | "FLAGGED" },
): Promise<void> {
  const facts = await personFactsOrThrow(db, input.personId);
  authorize(actor, "b3.manage", { person: facts });
  await withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    const before = await tx.personSensitive.findUnique({ where: { personId: input.personId } });
    if (!b3Due(before?.b3CheckedAt ?? null, input.checkedAt)) {
      throw new DomainError(
        "INVALID_DATA",
        `Le B3 est déjà vérifié pour ${String(input.checkedAt.getUTCFullYear())} : une vérification par année civile.`,
      );
    }
    const data = {
      b3CheckedAt: input.checkedAt,
      b3Status: input.status,
      b3CheckedById: actor.userId,
      updatedById: actor.userId,
    };
    const after = before
      ? await tx.personSensitive.update({ where: { personId: input.personId }, data })
      : await tx.personSensitive.create({
          data: { personId: input.personId, ...data, createdById: actor.userId },
        });
    if (before) audit.updated("PersonSensitive", after.id, before, after);
    else audit.created("PersonSensitive", after.id, after);
    audit.log({
      action: "UPDATE",
      entity: "Person",
      entityId: input.personId,
      field: "b3Check",
      newValue: { checkedAt: input.checkedAt.toISOString().slice(0, 10) },
    });
  });
}

export interface B3ToCheck {
  personId: string;
  ref: string;
  firstName: string;
  lastName: string;
  lastCheckedAt: Date | null;
}

/**
 * « B3 à vérifier cette année »: present regular supervisors of
 * minors without a check in the current civil year. Dates only, never the
 * outcome.
 */
export async function b3ToCheck(db: DbOrTx, actor: Actor, day: Date): Promise<B3ToCheck[]> {
  if (!canSome(actor, "b3.manage")) authorize(actor, "b3.manage");
  const startOfYear = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const rows = await db.person.findMany({
    where: {
      regularMinorSupervisor: true,
      status: { in: ["ACTIVE", "PAUSED"] },
      archivedAt: null,
      OR: [
        { sensitive: null },
        { sensitive: { b3CheckedAt: null } },
        { sensitive: { b3CheckedAt: { lt: startOfYear } } },
      ],
    },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: {
      id: true,
      ref: true,
      firstName: true,
      lastName: true,
      sensitive: { select: { b3CheckedAt: true } },
    },
  });
  return rows.map((r) => ({
    personId: r.id,
    ref: r.ref,
    firstName: r.firstName,
    lastName: r.lastName,
    lastCheckedAt: r.sensitive?.b3CheckedAt ?? null,
  }));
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
  const [sensitive, contacts, documents] = await Promise.all([
    db.personSensitive.findMany({ where: { personId }, select: { id: true } }),
    db.emergencyContact.findMany({ where: { personId }, select: { id: true } }),
    db.document.findMany({ where: { personId }, select: { id: true, storageKey: true } }),
  ]);
  return {
    rowIds: [...sensitive, ...contacts, ...documents].map((r) => r.id),
    storageKeys: documents.map((d) => d.storageKey),
  };
}

// ---------------------------------------------------------------------------
// Erasure of the address and birth once the NIVOL is added (ADR-084; rules in
// erasure.ts). OFF by default. `eraseIfReady` is the only code able to erase,
// and only for somebody who carries the mark, set by `markForErasure` alone.
// Locks, always in this order: person, `person_sensitive`, dossiers by id.
// ---------------------------------------------------------------------------

/**
 * What the « Ajouter le NIVOL » screen must announce. `ADDRESS`: a minor, one
 * copy that says so is enough. `UNREADABLE`: a birth cannot be read, nothing
 * goes until somebody has looked. Says nothing of the values.
 */
export async function erasureAnnouncement(
  db: DbOrTx,
  personId: string,
  now: Date = new Date(),
): Promise<ErasureAnnouncement> {
  if ((await automationSettings(db)).sensitiveErasure !== "ON") return "NONE";
  const plan = erasurePlan({ ...(await held(db, personId)), ...READY }, toParisDay(now));
  if (plan.waits) return "UNREADABLE";
  return plan.birth ? "ADDRESS_AND_BIRTH" : "ADDRESS";
}

const READY = {
  enabled: true,
  hasNivol: true,
  openCandidacy: false,
  dossierInProgress: false,
  attestation: "NONE",
} as const;

/** What her page and her dossiers hold today, without a lock. */
async function held(db: DbOrTx, personId: string) {
  const page = await db.personSensitive.findUnique({ where: { personId } });
  const dossiers = await dossierHoldings(db, personId);
  return {
    page,
    births: [...dossiers.births, ...(page?.birthDate ? [page.birthDate] : [])],
    unreadable: dossiers.unreadable,
    unreadableDraft: dossiers.unreadableDraft,
    address: dossiers.address || ADDRESS_FIELDS.some((f) => (page?.[f] ?? null) !== null),
    birth: dossiers.birth || BIRTH_FIELDS.some((f) => (page?.[f] ?? null) !== null),
  };
}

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
): Promise<void> {
  if (await sensitiveErasureOn(tx)) await lockPerson(tx, personId);
  if ((await erasureAnnouncement(tx, personId, now)) !== announced) {
    throw new DomainError("STALE_CANDIDACY", "Le réglage a changé. Recharge la page.");
  }
}

/** An erasure that should be done and is not. */
export interface OverdueErasure {
  /** `READY`: nothing is missing, the next try erases. */
  reason: WaitReason | "READY";
  /**
   * With `UNREADABLE`: only an unsent draft cannot be read (a birth typed
   * halfway). It never solves itself: somebody has to correct that draft.
   */
  unreadableDraft: boolean;
}

/**
 * Is an erasure late for this person, and why? Null when the setting is OFF,
 * without a mark, when nothing is left, or for a minor whose birth only waits
 * for her 18 years. The attestation counts as filed once recorded: only
 * `attestationFiled` reads the file. Writes nothing.
 */
export async function erasureOverdue(
  db: DbOrTx,
  personId: string,
  now: Date = new Date(),
): Promise<OverdueErasure | null> {
  if ((await automationSettings(db)).sensitiveErasure !== "ON") return null;
  const facts = await held(db, personId);
  if (!facts.page?.erasureDueAt) return null;
  const { nivol } = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  const recorded = nivol !== null && (await recordedAttestation(db, personId, nivol)) !== null;
  const plan = erasurePlan(
    {
      ...facts,
      enabled: true,
      hasNivol: nivol !== null,
      openCandidacy: (await db.candidacy.count({ where: { personId, closedAt: null } })) > 0,
      dossierInProgress: await dossierInProgress(db, personId, now),
      attestation: !(await latestComplete(db, personId)) ? "NONE" : recorded ? "FILED" : "PENDING",
    },
    toParisDay(now),
  );
  if (!facts.address && !(facts.birth && plan.keepUntil === null)) return null;
  return {
    reason: plan.waits ?? "READY",
    unreadableDraft: plan.waits === "UNREADABLE" && facts.unreadableDraft,
  };
}

/**
 * Was the birth that the attestation needs erased from the latest complete
 * dossier? A dossier that never had one is not concerned.
 */
export async function attestationBirthErased(db: DbOrTx, personId: string): Promise<boolean> {
  const { birth } = await erasureDates(db, personId);
  return birth !== null && (await completeWithoutBirth(db, personId));
}

/** When the address and the birth were erased (never the values). */
export async function erasureDates(
  db: DbOrTx,
  personId: string,
): Promise<{ address: Date | null; birth: Date | null }> {
  const page = await db.personSensitive.findUnique({
    where: { personId },
    select: { addressErasedAt: true, birthErasedAt: true },
  });
  return { address: page?.addressErasedAt ?? null, birth: page?.birthErasedAt ?? null };
}

/** Does a birth still held say that she is a minor? */
export async function heldBirthSaysMinor(
  db: DbOrTx,
  personId: string,
  day: Date,
): Promise<boolean> {
  return isMinorOn(youngestBirth((await held(db, personId)).births), day);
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
 * Marks a person: an erasure is owed. Does nothing while the setting is OFF, or
 * when the mark is already there (its first date stays). Call it only where the
 * rules say so: a NIVOL added, an application abandoned by somebody who has a
 * NIVOL, a minor's birth imported, and the command.
 */
export async function markForErasure(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  now: Date,
): Promise<void> {
  if (!(await sensitiveErasureOn(tx))) return;
  const { page } = await lockPerson(tx, personId);
  if (page?.erasureDueAt) return;
  if (!page) {
    const created = await tx.personSensitive.create({ data: { personId, erasureDueAt: now } });
    audit.created("PersonSensitive", created.id, created);
    return;
  }
  await tx.personSensitive.update({ where: { id: page.id }, data: { erasureDueAt: now } });
  audit.updated("PersonSensitive", page.id, page, { erasureDueAt: now });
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
   * Ready. `address` and `birth` say what was erased by **this** call.
   * `keepUntil`: a minor, her birth and the mark stay until that day. It gives
   * the birth date away: never log it nor print it.
   */
  | { status: "DONE"; address: boolean; birth: boolean; keepUntil: Date | null };

/**
 * Erases the address and birth of a person, on her page and in every dossier,
 * if and only if the setting is ON, she is marked and everything is ready
 * (`erasurePlan`). Otherwise writes nothing. Everything it decides on is read
 * again here, under its locks. In doubt it keeps the data and waits. `filed` is what `attestationFiled` read back.
 *
 * Final: only a backup gives the values back.
 */
export async function eraseIfReady(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  filed: FiledAttestation | null,
  now: Date,
): Promise<ErasureOutcome> {
  if (!(await sensitiveErasureOn(tx))) return { status: "WAITING", reason: "OFF" };
  const { person, page } = await lockPerson(tx, personId);
  if (!person || !page?.erasureDueAt) return { status: "UNMARKED" };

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
      attestation: await attestationStatus(tx, personId, person.nivol, filed),
      births,
      unreadable: dossiers.unreadable,
    },
    toParisDay(now),
  );
  if (plan.waits) return { status: "WAITING", reason: plan.waits };

  const inDossiers = async (what: { address: boolean; birth: boolean }) =>
    (await eraseDossierAnswers(tx, personId, what)) > 0;
  const fromDossiers = {
    address: await inDossiers({ address: true, birth: false }),
    birth: plan.birth && (await inDossiers({ address: false, birth: true })),
  };
  const address = fromDossiers.address || ADDRESS_FIELDS.some((f) => page[f] !== null);
  const birth = plan.birth && (fromDossiers.birth || BIRTH_FIELDS.some((f) => page[f] !== null));

  const changes: Prisma.PersonSensitiveUncheckedUpdateInput = {};
  if (address) {
    for (const field of ADDRESS_FIELDS) changes[field] = null;
    changes.addressErasedAt = now;
  }
  if (birth) {
    for (const field of BIRTH_FIELDS) changes[field] = null;
    changes.birthErasedAt = now;
  }
  if (plan.birth) {
    changes.erasureDueAt = null;
  } else {
    // A minor: her page holds the date, and never says that it was erased.
    const copied = page.birthDate ? null : youngestBirth(births);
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
  if (address || birth) {
    audit.log({
      action: "UPDATE",
      entity: "SensitiveErasure",
      entityId: personId,
      field: "erased",
      newValue: [...(address ? ["adresse"] : []), ...(birth ? ["naissance"] : [])],
    });
  } else if (plan.birth) {
    audit.updated("PersonSensitive", page.id, page, { erasureDueAt: null });
  }
  return { status: "DONE", address, birth, keepUntil: plan.keepUntil };
}

/** `filed` was read before the locks: the same document must still be the recorded one. */
async function attestationStatus(
  tx: Tx,
  personId: string,
  nivol: string | null,
  filed: FiledAttestation | null,
): Promise<"NONE" | "PENDING" | "FILED"> {
  if (!(await latestComplete(tx, personId))) return "NONE";
  const recorded = nivol && filed ? await recordedAttestation(tx, personId, nivol) : null;
  return recorded && recorded.documentId === filed?.documentId && recorded.sha256 === filed.sha256
    ? "FILED"
    : "PENDING";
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
