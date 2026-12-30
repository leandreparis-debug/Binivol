import { createHmac } from "node:crypto";
import type { SignatureMethod, SignerRole } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { dossierAge, migrateDossierData, type DossierDraft } from "@/lib/dossierSchema";
import { contentDisposition, documentFileName } from "@/lib/fileNames";
import { PROFILE_LABELS } from "@/lib/labels";
import { MAIL_NOT_SENT } from "@/lib/mailTexts";
import { isoDay } from "@/lib/todos";
import { withAudit, type Actor as AuditActor, type AuditRecorder } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { inTransaction } from "../db";
import { DomainError } from "../errors";
import { finalDocumentsMail } from "../mail/templates";
import { MailUnavailableError, type MailService } from "../mail/types";
import { renderTemplate, type SignatureImage } from "../pdf/fill";
import { MAPPINGS } from "../pdf/mappings";
import { renderProof, type ProofSigner } from "../pdf/proof";
import {
  ENCLOSURES,
  loadEnclosure,
  loadFont,
  loadHandwriting,
  loadTemplate,
  sha256,
  TEMPLATES,
  type EnclosureKey,
  type TemplateKey,
} from "../pdf/templates";
import type { Actor } from "../policy/types";
import { derivedKey } from "../secrets";
import { automationSettings, erasureSwitch } from "../automationSettings";
import { lockArrival } from "../locks";
import {
  attestationBirthErased,
  attestationLacksBirth,
  countedAttestations,
  eraseIfReady,
  erasureDates,
  lockPerson,
} from "../sensitive";
import { changeStage } from "../services/candidacies";
import { dossierSettings } from "../settings";
import { checkSignaturePng, checkTypedSignature } from "../signature/png";
import { newStorageKey, type StorageService } from "../storage";
import {
  attestationFile,
  latestComplete,
  NIVOL_VERSION,
  recordedAttestations,
  type FiledAttestation,
} from "./store";

export type { FiledAttestation };

/**
 * Electronic signature of a submitted dossier (step 8, docs/signature.md):
 * signatures of the volunteer and of the legal guardian (from the dossier
 * link, without a code: ADR-072, or on site), the
 * countersignature of the charte, the generation and storage of the final
 * PDFs, the proof, the e-mail of the documents and the move to GAIA.
 *
 * Third module allowed to read dossiers (with sensitive.ts and store.ts,
 * architecture test): every write is audited, sensitive values masked.
 */

const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[];
const CLAIM_MS = 10 * 60 * 1000;
export type SignerParty = "VOLUNTEER" | "PARENT";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

async function loadSubmission(db: DbOrTx, submissionId: string) {
  const row = await db.dossierSubmission.findUnique({
    where: { id: submissionId },
    include: {
      signatures: { orderBy: { signedAt: "asc" } },
      person: { select: { id: true, ref: true, firstName: true, lastName: true } },
    },
  });
  if (!row) throw new DomainError("INVALID_DATA", "Dossier introuvable.");
  const data = migrateDossierData(row.data, row.schemaVersion).data;
  const day = toParisDay(row.submittedAt ?? new Date());
  const age = dossierAge(data, day);
  // A parent signed: she was a minor when she sent this dossier, even if her
  // birth was erased or typed again since.
  const minor = row.signatures.some((s) => s.signerRole === "PARENT") || (age !== null && age < 18);
  return { row, data, minor };
}

type Loaded = Awaited<ReturnType<typeof loadSubmission>>;

const requiredRoles = (minor: boolean): SignerParty[] =>
  minor ? ["VOLUNTEER", "PARENT"] : ["VOLUNTEER"];

function party(data: DossierDraft, role: SignerParty) {
  const id = data.identity ?? {};
  const g = data.guardian ?? {};
  return role === "VOLUNTEER"
    ? {
        firstName: id.firstName ?? "",
        fullName: `${id.firstName ?? ""} ${id.lastName ?? ""}`.trim(),
        email: (data.contact?.email ?? "").trim(),
        quality: null,
      }
    : {
        firstName: g.firstName ?? "",
        fullName: `${g.firstName ?? ""} ${g.lastName ?? ""}`.trim(),
        email: (g.email ?? "").trim(),
        quality: g.quality ?? "Représentant légal",
      };
}

/**
 * The people of `dossiersToCountersign`, with the day (Paris, `AAAA-MM-JJ`)
 * since which their dossier waits. Dates only, nothing of the dossier.
 */
export async function dossierSignedDays(db: DbOrTx): Promise<Map<string, string>> {
  const rows = await db.dossierSubmission.findMany({
    where: { status: "SIGNED" },
    orderBy: { createdAt: "desc" },
    select: { personId: true, signedAt: true, submittedAt: true, createdAt: true },
  });
  // The oldest one waits the longest: it is written last.
  return new Map(
    rows.map((r) => [r.personId, isoDay(toParisDay(r.signedAt ?? r.submittedAt ?? r.createdAt))]),
  );
}

export interface SigningState {
  submissionId: string;
  status: Loaded["row"]["status"];
  minor: boolean;
  required: SignerParty[];
  signed: { role: SignerRole; name: string; signedAt: Date; method: SignatureMethod }[];
  /** Who signs now (null once the volunteer and the guardian have signed). */
  next: SignerParty | null;
  nextSigner: { firstName: string; fullName: string } | null;
  documents: { key: TemplateKey; label: string; fileName: string }[];
}

function stateOf(loaded: Loaded): SigningState {
  const { row, data, minor } = loaded;
  const required = requiredRoles(minor);
  const signedRoles = new Set(row.signatures.map((s) => s.signerRole));
  const next =
    row.status === "SUBMITTED" ? (required.find((r) => !signedRoles.has(r)) ?? null) : null;
  const id = data.identity ?? {};
  return {
    submissionId: row.id,
    status: row.status,
    minor,
    required,
    signed: row.signatures.map((s) => ({
      role: s.signerRole,
      name: s.signerName,
      signedAt: s.signedAt,
      method: s.method,
    })),
    next,
    nextSigner: next
      ? {
          firstName: party(data, next).firstName,
          fullName: party(data, next).fullName,
        }
      : null,
    documents: TEMPLATE_KEYS.map((key) => ({
      key,
      label: TEMPLATES[key].label,
      fileName: documentFileName(id.lastName ?? "", id.firstName ?? "", TEMPLATES[key].suffix),
    })),
  };
}

export async function signingState(db: DbOrTx, submissionId: string): Promise<SigningState> {
  return stateOf(await loadSubmission(db, submissionId));
}

const SIGNING_ACTOR: AuditActor = { userId: null, label: "Signataire (dossier en ligne)" };

/**
 * After a failure, deletes the stored files that no row names. The connection
 * may have dropped after the COMMIT, which may even still be running: the rows are
 * read again once whatever was writing about this person has ended. In doubt, the
 * files stay: a file too many, never a proof lost.
 */
async function deleteUnrecorded(
  db: DbOrTx,
  storage: StorageService,
  personId: string,
  keys: readonly string[],
): Promise<void> {
  try {
    const unnamed = await inTransaction(db, async (tx) => {
      await lockArrival(tx, personId);
      await tx.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR UPDATE`;
      const found = [];
      for (const key of keys) {
        const rows =
          (await tx.document.count({ where: { storageKey: key } })) +
          (await tx.signature.count({ where: { imageKey: key } }));
        if (rows === 0) found.push(key);
      }
      return found;
    });
    for (const key of unnamed) await storage.delete(key).catch(() => undefined);
  } catch {
    // Not sure: keep them.
  }
}

// ---------------------------------------------------------------------------
// Signatures of the volunteer and of the legal guardian
// ---------------------------------------------------------------------------

export type SignatureInput = { kind: "drawn"; png: Uint8Array } | { kind: "typed"; name: string };

/**
 * How the signer is recognised: the personal dossier link (the candidate's
 * own link, without a code: ADR-072), or, on site, the identity checked in
 * person by the signed-in responsible.
 */
export type Verification =
  { kind: "link" } | { kind: "in-person"; actor: Actor; confirmed: boolean };

export function ipHash(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return createHmac("sha256", derivedKey("ip-hash")).update(ip).digest("hex");
}

const ALREADY_SIGNED = "Cette signature a déjà été enregistrée.";

/**
 * Signature of the volunteer or of the legal guardian: dossier link (or
 * identity checked in person by a signed-in responsible), drawn image (stored) or typed
 * name. When every required signer has signed, the dossier is SIGNED (to
 * countersign) and the link is marked used (ADR-044).
 */
export async function signAsParty(
  db: Db,
  storage: StorageService,
  input: {
    submissionId: string;
    role: SignerParty;
    verification: Verification;
    signature: SignatureInput;
    userAgent: string | null;
    ip: string | null;
  },
  now = new Date(),
): Promise<SigningState> {
  const loaded = await loadSubmission(db, input.submissionId);
  const state = stateOf(loaded);
  if (state.next !== input.role) {
    throw new DomainError("SIGNATURE_STATE", "Ce n'est pas le moment de cette signature.");
  }
  const who = party(loaded.data, input.role);

  // 1. Verification.
  let method: SignatureMethod = "DOSSIER_LINK";
  let verifiedById: string | null = null;
  if (input.verification.kind === "in-person") {
    if (!input.verification.confirmed) {
      throw new DomainError(
        "SIGNATURE_INVALID",
        "Coche « J'ai vérifié l'identité de la personne » pour signer sur place.",
      );
    }
    method = "IN_PERSON";
    verifiedById = input.verification.actor.userId;
  }

  // 2. The signature itself: a real trace (stored) or the exact full name.
  let imageKey: string | null = null;
  let typedName: string | null = null;
  if (input.signature.kind === "drawn") {
    checkSignaturePng(input.signature.png);
    imageKey = newStorageKey("png", "signatures");
    try {
      await storage.put(imageKey, Buffer.from(input.signature.png), "image/png");
    } catch (error) {
      throw new DomainError(
        "STORAGE_UNAVAILABLE",
        "La signature ne peut pas être enregistrée pour le moment (stockage indisponible). Réessaie plus tard, ou signe en saisissant ton nom.",
        { cause: error },
      );
    }
  } else {
    typedName = checkTypedSignature(input.signature.name, who.fullName);
  }

  // 3. The proof row, and the state of the dossier.
  const actor: AuditActor =
    input.verification.kind === "in-person"
      ? {
          userId: input.verification.actor.userId,
          label: `${input.verification.actor.name} (sur place)`,
        }
      : SIGNING_ACTOR;
  try {
    await withAudit(db, actor, async (tx, audit) => {
      await lockArrival(tx, loaded.row.personId);
      // « Classer ce dossier » may have come since it was read.
      const [current] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM dossier_submissions
        WHERE id = ${input.submissionId} FOR UPDATE`;
      if (current?.status !== "SUBMITTED") {
        const twice = await tx.signature.count({
          where: { submissionId: input.submissionId, signerRole: input.role },
        });
        throw new DomainError(
          "SIGNATURE_STATE",
          twice > 0 ? ALREADY_SIGNED : "Ce dossier a changé d'état.",
        );
      }
      const signature = await tx.signature.create({
        data: {
          submissionId: input.submissionId,
          signerRole: input.role,
          signerName: who.fullName,
          signerQuality: who.quality,
          imageKey,
          typedName,
          method,
          verifiedById,
          signedAt: now,
          userAgent: input.userAgent?.slice(0, 400) ?? null,
          ipHash: ipHash(input.ip),
        },
      });
      audit.created("Signature", signature.id, signature);
      const signedRoles = new Set([...loaded.row.signatures.map((s) => s.signerRole), input.role]);
      if (state.required.every((r) => signedRoles.has(r))) {
        const updated = await tx.dossierSubmission.updateMany({
          where: { id: input.submissionId, status: "SUBMITTED" },
          data: { status: "SIGNED", signedAt: now },
        });
        if (updated.count === 0)
          throw new DomainError("SIGNATURE_STATE", "Ce dossier a changé d'état.");
        audit.log({
          action: "UPDATE",
          entity: "DossierSubmission",
          entityId: input.submissionId,
          field: "status",
          oldValue: "SUBMITTED",
          newValue: "SIGNED",
        });
        if (loaded.row.linkId) {
          await tx.dossierLink.update({ where: { id: loaded.row.linkId }, data: { usedAt: now } });
          audit.log({
            action: "UPDATE",
            entity: "DossierLink",
            entityId: loaded.row.linkId,
            field: "usedAt",
            newValue: now,
          });
        }
      }
    });
  } catch (error) {
    if (imageKey) await deleteUnrecorded(db, storage, loaded.row.personId, [imageKey]);
    // Unique (dossier, role): someone signed for this role in the meantime.
    if (
      error instanceof Error &&
      /signatures_submission_id_signer_role_key|Unique constraint/.test(error.message)
    ) {
      throw new DomainError("SIGNATURE_STATE", ALREADY_SIGNED, {
        cause: error,
      });
    }
    throw error;
  }
  return stateOf(await loadSubmission(db, input.submissionId));
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

async function imagesOf(
  storage: StorageService,
  signatures: Loaded["row"]["signatures"],
  extra: Partial<Record<SignerRole, SignatureImage>> = {},
): Promise<Partial<Record<SignerRole, SignatureImage>>> {
  const images: Partial<Record<SignerRole, SignatureImage>> = { ...extra };
  for (const s of signatures) {
    if (s.typedName) images[s.signerRole] = { typedName: s.typedName, signedAt: s.signedAt };
    else if (s.imageKey) {
      try {
        images[s.signerRole] = {
          png: new Uint8Array(await storage.get(s.imageKey)),
          signedAt: s.signedAt,
        };
      } catch (error) {
        throw new DomainError(
          "STORAGE_UNAVAILABLE",
          "Une signature n'a pas pu être relue dans le stockage : génération impossible pour le moment.",
          { cause: error },
        );
      }
    }
  }
  return images;
}

/**
 * Is something that this document prints erased from the dossier (ADR-084,
 * ADR-093)? The attestation does not name the person to notify.
 */
async function answersErased(db: DbOrTx, loaded: Loaded, key: TemplateKey): Promise<boolean> {
  const { identity, contact, emergency } = loaded.data;
  const dates = await erasureDates(db, loaded.row.personId);
  return (
    (!contact?.street && dates.address !== null) ||
    (!identity?.birthDate && dates.birth !== null) ||
    (key !== "aptitude" && !emergency?.lastName && dates.contacts !== null)
  );
}

/**
 * A document as it will be signed, generated on the fly (never stored),
 * marked « Aperçu », without signatures. Refused once an answer it prints
 * is erased: it would no longer look like what was signed.
 */
export async function previewDocument(
  db: DbOrTx,
  submissionId: string,
  key: TemplateKey,
  now = new Date(),
): Promise<{ bytes: Uint8Array; fileName: string; disposition: string }> {
  const loaded = await loadSubmission(db, submissionId);
  if (await answersErased(db, loaded, key)) {
    throw new DomainError(
      "SIGNATURE_STATE",
      "Des réponses de ce dossier sont effacées : pas d'aperçu. Ouvre le PDF signé, dans Documents.",
    );
  }
  const settings = await dossierSettings(db);
  const id = loaded.data.identity ?? {};
  const bytes = await renderTemplate({
    template: await loadTemplate(key),
    font: await loadFont(),
    mapping: MAPPINGS[key]({
      data: loaded.data,
      ulName: settings.ulName,
      ulCity: settings.ulCity,
      signedAt: null,
      crf: null,
      minor: loaded.minor,
    }),
    images: {},
    title: `${TEMPLATES[key].label} (aperçu)`,
    producedAt: now,
    preview: true,
  });
  const fileName = `Aperçu_${documentFileName(id.lastName ?? "", id.firstName ?? "", TEMPLATES[key].suffix)}`;
  return { bytes, fileName, disposition: contentDisposition(fileName, "inline") };
}

export const isTemplateKey = (key: string): key is TemplateKey => Object.hasOwn(TEMPLATES, key);
export const isEnclosureKey = (key: string): key is EnclosureKey => Object.hasOwn(ENCLOSURES, key);

/** The règlement or the code de conduite, as it is: the same file for everybody, no personal data. */
export async function enclosureDocument(
  key: EnclosureKey,
): Promise<{ bytes: Uint8Array; disposition: string }> {
  return {
    bytes: await loadEnclosure(key),
    disposition: contentDisposition(ENCLOSURES[key].file, "inline"),
  };
}

interface Generated {
  key: TemplateKey | "proof";
  kind: "DOSSIER" | "CHARTE" | "APTITUDE" | "OTHER";
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
}

const KIND: Record<TemplateKey, Generated["kind"]> = {
  dossier: "DOSSIER",
  charte: "CHARTE",
  aptitude: "APTITUDE",
};

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

// ---------------------------------------------------------------------------
// Countersignature
// ---------------------------------------------------------------------------

export function defaultQuality(actor: Actor): string {
  const order = ["TOPAZE", "DIAMANT", "ACTION", "LASER", "FORMAT", "FORMAT_GP"] as const;
  const profile = order.find((p) => actor.profiles.has(p));
  return profile ? PROFILE_LABELS[profile] : "Responsable de l'unité locale";
}

export interface CountersignResult {
  mailSent: boolean;
  mailError: string | null;
  documents: { fileName: string; sha256: string }[];
}

/**
 * Countersignature of the charte by a responsible (`dossier.manage`; her
 * session stands as verification), then, in order and resumed cleanly on a
 * failure: generation; storage; proof, documents, COMPLETE and GAIA in one
 * transaction; e-mail to the volunteer (and the guardian). Storage down:
 * nothing is marked signed. E-mail down: the documents are kept, « Renvoyer
 * l'e-mail » sends them again. With the `log` driver nothing leaves: the
 * e-mail is logged and `mailSent` is false.
 */
export async function countersign(
  db: Db,
  storage: StorageService,
  mail: MailService,
  actor: Actor,
  input: { submissionId: string; signature: SignatureInput; quality: string },
  now = new Date(),
): Promise<CountersignResult> {
  // 0. Claim: a second responsible is refused (state check).
  const claim = await db.dossierSubmission.updateMany({
    where: {
      id: input.submissionId,
      status: "SIGNED",
      OR: [
        { countersignStartedAt: null },
        { countersignStartedAt: { lt: new Date(now.getTime() - CLAIM_MS) } },
      ],
    },
    data: { countersignStartedAt: now },
  });
  if (claim.count === 0) {
    const current = await db.dossierSubmission.findUnique({
      where: { id: input.submissionId },
      select: { status: true },
    });
    throw new DomainError(
      "SIGNATURE_STATE",
      current?.status === "COMPLETE"
        ? "Ce dossier est déjà contresigné."
        : current?.status === "SIGNED"
          ? "Une contresignature est déjà en cours pour ce dossier."
          : "Le dossier n'est pas prêt à être contresigné : toutes les signatures ne sont pas réunies.",
    );
  }
  const stored: string[] = [];
  const release = async () => {
    await db.dossierSubmission
      .updateMany({
        where: { id: input.submissionId, status: "SIGNED" },
        data: { countersignStartedAt: null },
      })
      .catch(() => undefined);
    if (stored.length > 0) {
      const { personId } = await db.dossierSubmission
        .findUniqueOrThrow({ where: { id: input.submissionId }, select: { personId: true } })
        .catch(() => ({ personId: null }));
      if (personId) await deleteUnrecorded(db, storage, personId, stored);
    }
  };

  let generated: Generated[];
  let crfImageKey: string | null = null;
  let crfTypedName: string | null = null;
  const crfName = actor.name;
  const quality = input.quality.trim().slice(0, 80) || defaultQuality(actor);
  let loaded: Loaded;
  try {
    loaded = await loadSubmission(db, input.submissionId);
    const settings = await dossierSettings(db);
    const id = loaded.data.identity ?? {};
    let crfImage: SignatureImage;
    if (input.signature.kind === "drawn") {
      checkSignaturePng(input.signature.png);
      crfImage = { png: input.signature.png, signedAt: now };
    } else {
      crfTypedName = checkTypedSignature(input.signature.name, crfName);
      crfImage = { typedName: crfTypedName, signedAt: now };
    }

    // 1. Generation.
    const images = await imagesOf(storage, loaded.row.signatures, { CRF_REPRESENTATIVE: crfImage });
    const volunteerSignedAt =
      loaded.row.signatures.find((s) => s.signerRole === "VOLUNTEER")?.signedAt ?? now;
    const font = await loadFont();
    const handwriting = await loadHandwriting();
    const crf = { ...splitName(crfName), quality };
    generated = [];
    for (const key of TEMPLATE_KEYS) {
      const bytes = await renderTemplate({
        template: await loadTemplate(key),
        font,
        handwriting,
        mapping: MAPPINGS[key]({
          data: loaded.data,
          ulName: settings.ulName,
          ulCity: settings.ulCity,
          signedAt: volunteerSignedAt,
          crf,
          minor: loaded.minor,
        }),
        images,
        title: TEMPLATES[key].label,
        producedAt: now,
      });
      generated.push({
        key,
        kind: KIND[key],
        fileName: documentFileName(id.lastName ?? "", id.firstName ?? "", TEMPLATES[key].suffix),
        bytes,
        sha256: sha256(bytes),
      });
    }
    const signers: ProofSigner[] = [
      ...loaded.row.signatures.map((s) => ({
        role: s.signerRole,
        name: s.signerName,
        quality: s.signerQuality,
        method: s.method,
        verifiedEmail: s.verifiedEmail,
        verifiedBy: s.verifiedById
          ? s.verifiedById === actor.userId
            ? actor.name
            : "un responsable"
          : null,
        signedAt: s.signedAt,
        userAgent: s.userAgent,
        ipHash: s.ipHash,
        typed: s.typedName !== null,
      })),
      {
        role: "CRF_REPRESENTATIVE",
        name: crfName,
        quality,
        method: "SESSION",
        verifiedEmail: actor.email,
        verifiedBy: null,
        signedAt: now,
        userAgent: null,
        ipHash: null,
        typed: crfTypedName !== null,
      },
    ];
    const proof = await renderProof({
      font,
      person: {
        ref: loaded.row.person.ref,
        fullName: `${id.firstName ?? ""} ${id.lastName ?? ""}`.trim(),
      },
      ulName: settings.ulName,
      signers,
      documents: generated.map((g) => ({ fileName: g.fileName, sha256: g.sha256 })),
      producedAt: now,
    });
    generated.push({
      key: "proof",
      kind: "OTHER",
      fileName: documentFileName(id.lastName ?? "", id.firstName ?? "", "Preuve-de-signature"),
      bytes: proof,
      sha256: sha256(proof),
    });

    // 2. Storage (UL copy).
    try {
      if (input.signature.kind === "drawn") {
        crfImageKey = newStorageKey("png", "signatures");
        await storage.put(crfImageKey, Buffer.from(input.signature.png), "image/png");
        stored.push(crfImageKey);
      }
      for (const g of generated) {
        const key = newStorageKey("pdf", "documents");
        await storage.put(key, Buffer.from(g.bytes), "application/pdf");
        stored.push(key);
        (g as Generated & { storageKey?: string }).storageKey = key;
      }
    } catch (error) {
      throw new DomainError(
        "STORAGE_UNAVAILABLE",
        "Le stockage des documents est indisponible : rien n'a été signé côté unité locale. Réessaie quand le stockage sera configuré ou de nouveau joignable.",
        { cause: error },
      );
    }
  } catch (error) {
    await release();
    throw error;
  }

  // 3. Proof, documents, COMPLETE and GAIA, in one transaction.
  const hashes = Object.fromEntries(
    generated.filter((g) => g.key !== "proof").map((g) => [g.fileName, g.sha256]),
  );
  try {
    await withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
      await lockArrival(tx, loaded.row.personId);
      const fresh = await tx.dossierSubmission.updateMany({
        where: { id: input.submissionId, status: "SIGNED", countersignStartedAt: now },
        data: { status: "COMPLETE", completedAt: now, countersignStartedAt: null },
      });
      if (fresh.count === 0)
        throw new DomainError("SIGNATURE_STATE", "Ce dossier a changé d'état.");
      audit.log({
        action: "UPDATE",
        entity: "DossierSubmission",
        entityId: input.submissionId,
        field: "status",
        oldValue: "SIGNED",
        newValue: "COMPLETE",
      });
      const crfSignature = await tx.signature.create({
        data: {
          submissionId: input.submissionId,
          signerRole: "CRF_REPRESENTATIVE",
          signerName: crfName,
          signerQuality: quality,
          imageKey: crfImageKey,
          typedName: crfTypedName,
          method: "SESSION",
          verifiedEmail: actor.email,
          verifiedById: actor.userId,
          signedAt: now,
          documentHashes: hashes,
        },
      });
      audit.created("Signature", crfSignature.id, crfSignature);
      await tx.signature.updateMany({
        where: { submissionId: input.submissionId },
        data: { documentHashes: hashes },
      });
      for (const g of generated) {
        const previous = await tx.document.findMany({
          where: {
            personId: loaded.row.personId,
            kind: g.kind,
            copy: "UL",
            archivedAt: null,
            ...(g.kind === "OTHER" ? { submissionId: { not: null } } : {}),
          },
          select: { id: true, version: true },
        });
        for (const p of previous) {
          await tx.document.update({
            where: { id: p.id },
            data: { archivedAt: now, updatedById: actor.userId },
          });
          audit.archived("Document", p.id);
        }
        const version = Math.max(0, ...previous.map((p) => p.version)) + 1;
        const document = await tx.document.create({
          data: {
            personId: loaded.row.personId,
            kind: g.kind,
            copy: "UL",
            storageKey: (g as Generated & { storageKey: string }).storageKey,
            fileName: g.fileName,
            mimeType: "application/pdf",
            sizeBytes: g.bytes.length,
            sha256: g.sha256,
            version,
            submissionId: input.submissionId,
            uploadedById: actor.userId,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
        audit.created("Document", document.id, document);
      }
      const candidacy = await tx.candidacy.findFirst({
        where: { personId: loaded.row.personId, closedAt: null },
        select: { id: true, stage: true },
      });
      if (candidacy?.stage === "FILE") {
        await changeStage(
          tx,
          actor,
          {
            candidacyId: candidacy.id,
            expectedStage: "FILE",
            toStage: "GAIA",
            note: "Dossier signé et contresigné.",
            abandonReason: null,
            nextAction: "Créer le compte Gaia et le NIVOL",
            followUpAt: null,
          },
          toParisDay(now),
        );
      }
    });
  } catch (error) {
    await release();
    throw error;
  }

  // 4. E-mail (after the documents are safe).
  const sent = await sendFinal(db, mail, loaded, generated, now);
  return {
    ...sent,
    documents: generated.map((g) => ({ fileName: g.fileName, sha256: g.sha256 })),
  };
}

async function sendFinal(
  db: Db,
  mail: MailService,
  loaded: Loaded,
  files: { fileName: string; bytes: Uint8Array; key: TemplateKey | "proof" }[],
  now: Date,
): Promise<{ mailSent: boolean; mailError: string | null }> {
  const settings = await dossierSettings(db);
  const volunteer = party(loaded.data, "VOLUNTEER");
  const to = [volunteer.email, ...(loaded.minor ? [party(loaded.data, "PARENT").email] : [])]
    .filter(Boolean)
    .join(", ");
  const attachments = [
    ...files
      .filter((f) => f.key !== "proof")
      .map((f) => ({
        filename: f.fileName,
        content: Buffer.from(f.bytes),
        contentType: "application/pdf",
      })),
    ...(await Promise.all(
      (Object.keys(ENCLOSURES) as (keyof typeof ENCLOSURES)[]).map(async (k) => ({
        filename: ENCLOSURES[k].file,
        content: Buffer.from(await loadEnclosure(k)),
        contentType: "application/pdf",
      })),
    )),
  ];
  const message = finalDocumentsMail({
    template: settings.finalMailText,
    firstName: volunteer.firstName,
    ulName: settings.ulName,
    attachments: attachments.map((a) => a.filename.replace(/\.pdf$/, "")),
  });
  if (mail.driver === "log") {
    // Logged only: no sending date, or the dossier would look sent once SMTP is on.
    // The documents are already filed: a log that fails must not hide it.
    if (to) await mail.send({ to, ...message, attachments }).catch(() => undefined);
    return { mailSent: false, mailError: MAIL_NOT_SENT };
  }
  try {
    if (!to) throw new MailUnavailableError();
    await mail.send({ to, ...message, attachments });
    await db.dossierSubmission.update({
      where: { id: loaded.row.id },
      data: { finalMailSentAt: now, finalMailError: null },
    });
    return { mailSent: true, mailError: null };
  } catch (error) {
    const text =
      error instanceof MailUnavailableError
        ? "L'e-mail des documents n'a pas pu partir. Les documents sont rangés : utilise « Renvoyer l'e-mail »."
        : "L'e-mail des documents a échoué. Les documents sont rangés : utilise « Renvoyer l'e-mail ».";
    await db.dossierSubmission.update({
      where: { id: loaded.row.id },
      data: { finalMailError: text },
    });
    return { mailSent: false, mailError: text };
  }
}

/** « Renvoyer l'e-mail »: the stored UL copy is sent again (never regenerated). */
export async function resendFinalMail(
  db: Db,
  storage: StorageService,
  mail: MailService,
  actor: Actor,
  submissionId: string,
  now = new Date(),
): Promise<{ mailSent: boolean; mailError: string | null }> {
  const loaded = await loadSubmission(db, submissionId);
  if (loaded.row.status !== "COMPLETE") {
    throw new DomainError("SIGNATURE_STATE", "Le dossier n'est pas encore complet.");
  }
  const documents = await db.document.findMany({
    where: { submissionId, archivedAt: null, kind: { in: ["DOSSIER", "CHARTE", "APTITUDE"] } },
    orderBy: { kind: "asc" },
  });
  const files: { fileName: string; bytes: Uint8Array; key: TemplateKey }[] = [];
  for (const d of documents) {
    try {
      const bytes = new Uint8Array(await storage.get(d.storageKey));
      if (sha256(bytes) !== d.sha256) throw new Error("hash");
      files.push({
        fileName: d.fileName,
        bytes,
        key: d.kind === "DOSSIER" ? "dossier" : d.kind === "CHARTE" ? "charte" : "aptitude",
      });
    } catch (error) {
      throw new DomainError(
        "STORAGE_UNAVAILABLE",
        "Les documents n'ont pas pu être relus dans le stockage : renvoi impossible pour le moment.",
        { cause: error },
      );
    }
  }
  const result = await sendFinal(db, mail, loaded, files, now);
  await withAudit(db, { userId: actor.userId, label: actor.name }, (_tx, audit) => {
    audit.log({
      action: "UPDATE",
      entity: "DossierSubmission",
      entityId: submissionId,
      field: "finalMail",
      newValue: result.mailSent ? "renvoyé" : mail.driver === "log" ? "consigné" : "échec",
    });
    return Promise.resolve();
  });
  return result;
}

/** The signed documents of a dossier, as e-mailed. */
export const SIGNED_KINDS = ["DOSSIER", "CHARTE", "APTITUDE"] as const;

/**
 * What the database keeps about the e-mails of the complete dossiers with a
 * sending date (`../maintenance/finalMailDates.ts`): file names and sizes,
 * never the content of a dossier.
 */
export async function finalMailEvidence(db: DbOrTx) {
  const rows = await db.dossierSubmission.findMany({
    where: { status: "COMPLETE", finalMailSentAt: { not: null } },
    select: { id: true, finalMailSentAt: true },
  });
  const ids = rows.map((r) => r.id);
  const [documents, resends, mails] = await Promise.all([
    // Archived versions too: the certificate completed with the NIVOL replaces the one sent.
    db.document.findMany({
      where: { submissionId: { in: ids }, kind: { in: [...SIGNED_KINDS] } },
      select: { submissionId: true, kind: true, fileName: true, sizeBytes: true },
    }),
    db.auditLog.findMany({
      where: { entity: "DossierSubmission", entityId: { in: ids }, field: "finalMail" },
      select: { entityId: true, newValue: true },
    }),
    db.outboundMail.findMany({ select: { createdAt: true, attachments: true } }),
  ]);
  return { rows, documents, resends, mails };
}

/** Clears a sending date, unless it changed since it was read. The caller audits it. */
export async function clearFinalMailDate(tx: Tx, id: string, readAs: Date): Promise<boolean> {
  const { count } = await tx.dossierSubmission.updateMany({
    where: { id, status: "COMPLETE", finalMailSentAt: readAs },
    data: { finalMailSentAt: null },
  });
  return count > 0;
}

// ---------------------------------------------------------------------------
// Responsible side: state of the dossier (Intégration tab)
// ---------------------------------------------------------------------------

export interface SignatureStatus {
  submissionId: string;
  status: Loaded["row"]["status"];
  minor: boolean;
  volunteerSignedAt: Date | null;
  parentSignedAt: Date | null;
  countersignedAt: Date | null;
  finalMailSentAt: Date | null;
  finalMailError: string | null;
  /** The volunteer, the parent and the countersignature still to come. */
  waitingFor: "VOLUNTEER" | "PARENT" | "COUNTERSIGN" | null;
}

/** State of the signatures of the latest sent dossier of a person (no content). */
export async function signatureStatus(
  db: DbOrTx,
  personId: string,
): Promise<SignatureStatus | null> {
  const row = await db.dossierSubmission.findFirst({
    where: { personId, status: { in: ["SUBMITTED", "SIGNED", "COMPLETE"] } },
    orderBy: { submittedAt: "desc" },
    select: { id: true },
  });
  if (!row) return null;
  const loaded = await loadSubmission(db, row.id);
  const at = (role: SignerRole) =>
    loaded.row.signatures.find((s) => s.signerRole === role)?.signedAt ?? null;
  const state = stateOf(loaded);
  return {
    submissionId: row.id,
    status: loaded.row.status,
    minor: loaded.minor,
    volunteerSignedAt: at("VOLUNTEER"),
    parentSignedAt: at("PARENT"),
    countersignedAt: at("CRF_REPRESENTATIVE"),
    finalMailSentAt: loaded.row.finalMailSentAt,
    finalMailError: loaded.row.finalMailError,
    waitingFor:
      loaded.row.status === "SUBMITTED"
        ? state.next
        : loaded.row.status === "SIGNED"
          ? "COUNTERSIGN"
          : null,
  };
}

// ---------------------------------------------------------------------------
// Step 9: the aptitude certificate completed with the NIVOL
// ---------------------------------------------------------------------------

export type AttestationState = "none" | "pending" | "done" | "kept" | "noBirth";

/**
 * Is the aptitude certificate still waiting for the NIVOL? `pending` when the
 * person has a NIVOL and a complete dossier, but no active certificate made
 * with this NIVOL (an archived one, after an undone closure, does not count) nor
 * filed by hand since (`recordedAttestations`). Two states where it cannot be made any more:
 * `kept`: her NIVOL was corrected after her birth was erased. The certificate
 * would have no birth: it keeps the old number.
 * `noBirth`, setting ON: her signed dossier has no birth although one is known.
 */
export async function attestationState(db: DbOrTx, personId: string): Promise<AttestationState> {
  const [person, submission] = await Promise.all([
    db.person.findUniqueOrThrow({ where: { id: personId }, select: { nivol: true } }),
    latestComplete(db, personId),
  ]);
  if (!person.nivol || !submission) return "none";
  if ((await recordedAttestations(db, personId, person.nivol)).length > 0) return "done";
  if (await attestationBirthErased(db, personId)) return "kept";
  const { sensitiveErasure } = await automationSettings(db);
  if (sensitiveErasure === "ON" && (await attestationLacksBirth(db, personId))) return "noBirth";
  return "pending";
}

/** Is the attestation that counts one a responsible filed, not one made by Binivole? */
export async function attestationByHand(db: DbOrTx, personId: string): Promise<boolean> {
  const { nivol } = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  return nivol !== null && (await recordedAttestations(db, personId, nivol))[0]?.byHand === true;
}

/**
 * Is the attestation that counts really filed (`countedAttestations`)? Its file
 * is read back from the storage and its hash compared; null when anything is
 * missing, or the storage is down. `eraseIfReady` checks the rows again under
 * its locks.
 */
export async function attestationFiled(
  db: DbOrTx,
  storage: StorageService,
  personId: string,
): Promise<FiledAttestation | null> {
  const person = await db.person.findUnique({ where: { id: personId }, select: { nivol: true } });
  if (!person?.nivol) return null;
  return attestationFile(() => storage, await countedAttestations(db, personId, person.nivol));
}

const attestationNotStored = (cause?: unknown) =>
  new DomainError(
    "STORAGE_UNAVAILABLE",
    "Le stockage des documents est indisponible : l'attestation sera complétée plus tard (« Compléter l'attestation »).",
    { cause },
  );
const alreadyMade = () => new DomainError("SIGNATURE_STATE", "L'attestation est déjà complétée.");
const birthErased = () =>
  new DomainError(
    "SIGNATURE_STATE",
    "La naissance est effacée : l'attestation garde l'ancien numéro.",
  );
const noBirth = () =>
  new DomainError(
    "SIGNATURE_STATE",
    "Le dossier signé n'a pas de date de naissance lisible : l'attestation n'est pas faite, et rien n'est effacé.",
  );

/**
 * Regenerates the aptitude certificate with the person's NIVOL (step 9): a
 * new version of the UL copy, the previous one archived (never deleted), its
 * SHA-256 added to the proof (`documentHashes` of every signature, under
 * « <file> (NIVOL …) »). Storage down: nothing changes, clear message.
 *
 * For somebody marked for it (ADR-084), the address and birth are erased in the
 * same transaction, right after, and only if the stored file was read back with
 * its hash. Never made again once the birth is erased, nor, while the setting is
 * ON, without a birth that is known elsewhere, nor when one that counts can be
 * read back. A certificate filed by hand is never archived. The person is locked
 * first, then what the PDF was made from is checked again: an undo, a purge or
 * another attestation may have come meanwhile.
 */
export async function completeAttestation(
  db: DbOrTx,
  storage: StorageService,
  actor: Actor,
  personId: string,
  now = new Date(),
): Promise<{ documentId: string }> {
  const person = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  if (!person.nivol) throw new DomainError("INVALID_DATA", "La fiche n'a pas encore de NIVOL.");
  const submission = await latestComplete(db, personId);
  if (!submission) {
    throw new DomainError("INVALID_DATA", "Aucun dossier signé : pas d'attestation à compléter.");
  }
  // Its file is lost: it can be made again, as long as the birth is there.
  const recorded = await recordedAttestations(db, personId, person.nivol);
  if (await attestationFile(() => storage, recorded)) throw alreadyMade();
  if (await attestationBirthErased(db, personId)) throw birthErased();
  if ((await attestationState(db, personId)) === "noBirth") throw noBirth();
  const loaded = await loadSubmission(db, submission.id);
  const settings = await dossierSettings(db);
  const id = loaded.data.identity ?? {};
  const crf = loaded.row.signatures.find((s) => s.signerRole === "CRF_REPRESENTATIVE");
  const images = await imagesOf(storage, loaded.row.signatures);
  const bytes = await renderTemplate({
    template: await loadTemplate("aptitude"),
    font: await loadFont(),
    handwriting: await loadHandwriting(),
    mapping: MAPPINGS.aptitude({
      data: loaded.data,
      ulName: settings.ulName,
      ulCity: settings.ulCity,
      signedAt: loaded.row.signatures.find((s) => s.signerRole === "VOLUNTEER")?.signedAt ?? now,
      crf: crf ? { ...splitName(crf.signerName), quality: crf.signerQuality ?? "" } : null,
      minor: loaded.minor,
      nivol: person.nivol,
    }),
    images,
    title: TEMPLATES.aptitude.label,
    producedAt: now,
  });
  const fileName = documentFileName(
    id.lastName ?? "",
    id.firstName ?? "",
    TEMPLATES.aptitude.suffix,
  );
  const hash = sha256(bytes);
  const key = newStorageKey("pdf", "documents");
  try {
    await storage.put(key, Buffer.from(bytes), "application/pdf");
  } catch (error) {
    throw attestationNotStored(error);
  }
  try {
    const stored = await storage.get(key).catch(() => null);
    const readBack = stored !== null && sha256(new Uint8Array(stored)) === hash;
    return await withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
      const setting = await erasureSwitch(tx);
      const { person: current } = await lockPerson(tx, personId);
      const lost = recorded.map((r) => r.documentId);
      const nowRecorded = await recordedAttestations(tx, personId, person.nivol);
      if (current?.nivol === person.nivol && nowRecorded.some((r) => !lost.includes(r.documentId)))
        throw alreadyMade();
      if (await attestationBirthErased(tx, personId)) throw birthErased();
      if (setting.on && (await attestationLacksBirth(tx, personId))) throw noBirth();
      const dossier = await tx.dossierSubmission.findUnique({
        where: { id: submission.id },
        select: { data: true },
      });
      if (
        current?.nivol !== person.nivol ||
        (await latestComplete(tx, personId))?.id !== submission.id ||
        JSON.stringify(dossier?.data) !== JSON.stringify(loaded.row.data)
      ) {
        throw new DomainError(
          "SIGNATURE_STATE",
          "La fiche a changé entre-temps : recharge la page.",
        );
      }
      const previous = await tx.document.findMany({
        where: {
          personId,
          kind: "APTITUDE",
          copy: "UL",
          archivedAt: null,
          submissionId: { not: null },
        },
        select: { id: true, version: true },
      });
      for (const p of previous) {
        await tx.document.update({
          where: { id: p.id },
          data: { archivedAt: now, updatedById: actor.userId },
        });
        audit.archived("Document", p.id);
      }
      const all = await tx.document.findMany({
        where: { personId, kind: "APTITUDE", copy: "UL" },
        select: { version: true },
      });
      const document = await tx.document.create({
        data: {
          personId,
          kind: "APTITUDE",
          copy: "UL",
          storageKey: key,
          fileName,
          mimeType: "application/pdf",
          sizeBytes: bytes.length,
          sha256: hash,
          version: Math.max(0, ...all.map((d) => d.version)) + 1,
          submissionId: submission.id,
          uploadedById: actor.userId,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
      audit.created("Document", document.id, document);
      for (const s of loaded.row.signatures) {
        const hashes = { ...((s.documentHashes ?? {}) as Record<string, string>) };
        hashes[`${fileName} (NIVOL ${person.nivol ?? ""})`] = hash;
        await tx.signature.update({ where: { id: s.id }, data: { documentHashes: hashes } });
      }
      audit.log({
        action: "UPDATE",
        entity: "Document",
        entityId: document.id,
        field: "nivol",
        newValue: "attestation complétée avec le NIVOL",
      });
      const filed = readBack ? { documentId: document.id, sha256: hash } : null;
      const erasure = await eraseIfReady(tx, audit, personId, filed, now, setting);
      // An erasure is owed and the file is not safe: file nothing, so that
      // « Compléter l'attestation » stays on the page.
      if (!filed && erasure.status === "WAITING" && erasure.reason !== "OFF") {
        throw attestationNotStored();
      }
      return { documentId: document.id };
    });
  } catch (error) {
    await deleteUnrecorded(db, storage, personId, [key]);
    throw error;
  }
}

/**
 * Undo of a closure (step 9): every active certificate made with a NIVOL is
 * archived, whatever its date (she may have returned with the same number), and the latest version signed **without** a NIVOL is active
 * again: never one made with another number, nor with a birth corrected since.
 * A certificate filed by hand is not touched; no file is deleted. Runs inside
 * the caller's transaction.
 */
export async function revertNivolAttestation(
  tx: Tx,
  audit: AuditRecorder,
  actorId: string,
  personId: string,
  now = new Date(),
): Promise<number> {
  const signatures = await tx.signature.findMany({
    where: { submission: { personId } },
    select: { documentHashes: true },
  });
  // Countersigned: the hash is kept under the plain name of the file.
  const plain = new Set(
    signatures.flatMap((s) =>
      Object.entries((s.documentHashes ?? {}) as Record<string, unknown>)
        .filter(([name]) => !NIVOL_VERSION.test(name))
        .map(([, hash]) => hash),
    ),
  );
  const versions = await tx.document.findMany({
    where: { personId, kind: "APTITUDE", copy: "UL", submissionId: { not: null } },
    orderBy: [{ createdAt: "desc" }, { version: "desc" }],
    select: { id: true, sha256: true, archivedAt: true },
  });
  const withNivol = versions.filter((d) => !d.archivedAt && !plain.has(d.sha256));
  if (withNivol.length === 0) return 0;
  for (const d of withNivol) {
    await tx.document.update({
      where: { id: d.id },
      data: { archivedAt: now, updatedById: actorId },
    });
    audit.archived("Document", d.id);
  }
  const signed = versions.find((d) => plain.has(d.sha256));
  if (signed?.archivedAt) {
    await tx.document.update({
      where: { id: signed.id },
      data: { archivedAt: null, updatedById: actorId },
    });
    audit.log({
      action: "UPDATE",
      entity: "Document",
      entityId: signed.id,
      field: "archivedAt",
      newValue: "rétablie (clôture annulée)",
    });
  }
  return withNivol.length;
}
