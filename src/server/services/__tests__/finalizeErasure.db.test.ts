import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { reenterSchema } from "@/lib/candidacyForms";
import { toParisDay } from "@/lib/dates";
import { withAudit } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import {
  attestationFiled,
  attestationState,
  completeAttestation,
  previewDocument,
  resendFinalMail,
  signAsParty,
  signatureStatus,
} from "@/server/dossier/signing";
import type { Actor } from "@/server/policy/types";
import {
  eraseIfReady,
  erasureAnnouncement,
  erasureOverdue,
  markForErasure,
} from "@/server/sensitive";
import { changeStage, reengagePerson } from "@/server/services/candidacies";
import { createDossierLink, setDossierAside } from "@/server/services/dossiers";
import {
  enterAddressAndBirthAgain,
  gaiaBlock,
  reentryOpen,
  undoFinalize,
} from "@/server/services/gaia";
import { correctPersonNivol } from "@/server/services/personWrites";
import { purgePeople } from "@/server/services/purge";
import { createDb, type Db } from "@/server/db";
import { saveDraft, submitDraft } from "@/server/dossier/store";
import { memoryStorage } from "@/server/storage/memory";
import { fakeSignature } from "@/test/png";
import {
  abandon,
  arrivalNivol,
  countersignDossier,
  factsOf,
  finalizeArrival,
  inbox,
  paperAtGaia,
  PARENT_EMAIL,
  signedAtGaia,
  signedDossier,
  toGaia,
} from "@/test/db/arrivals";
import { getTestDb } from "@/test/db/testDatabase";
import { pdfText } from "@/test/pdfText";

/**
 * The NIVOL, the attestation, the undo and the re-entry, with the erasure of
 * the address and birth (ADR-084). Real services, real PDFs, fictional data.
 */
const db = getTestDb();
const today = toParisDay();
const DAY = 86_400_000;
let actor: Actor;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const yearsAgo = (years: number, days = 0) =>
  iso(
    new Date(
      Date.UTC(today.getUTCFullYear() - years, today.getUTCMonth(), today.getUTCDate()) +
        days * DAY,
    ),
  );
const ADULT = "1990-05-04";
const MINOR = yearsAgo(17);
/** Under 18 sixty days ago, an adult today. */
const FORMER_MINOR = yearsAgo(18, -10);
const SIXTY_DAYS_AGO = new Date(Date.now() - 60 * DAY);

const ADDRESS = {
  street: "12 allée des Essais",
  addressComplement: "Bâtiment Fictif",
  postalCode: "78000",
  city: "Villefictive",
  country: "France",
};
const PLACE = { birthCity: "Naissanceville", birthDepartment: "78", birthCountry: "France" };
const NO_ADDRESS = {
  street: null,
  addressComplement: null,
  postalCode: null,
  city: null,
  country: null,
};
const NO_BIRTH = { birthDate: null, birthCity: null, birthDepartment: null, birthCountry: null };
const CHANGED = "Le réglage a changé. Recharge la page.";
const TYPE_AGAIN = "Ressaisis d'abord sa naissance : l'attestation en a besoin.";

const setting = (value: "ON" | "OFF") =>
  db.setting.update({ where: { key: "SENSITIVE_ERASURE" }, data: { value } });
const page = (personId: string) => db.personSensitive.findUniqueOrThrow({ where: { personId } });
const nivolOf = async (id: string) => (await db.person.findUniqueOrThrow({ where: { id } })).nivol;
const answersOf = async (id: string) =>
  (await db.dossierSubmission.findUniqueOrThrow({ where: { id } })).data as {
    identity: object;
    contact: object;
  };
const attestations = (personId: string) =>
  db.document.findMany({ where: { personId, kind: "APTITUDE" }, orderBy: { version: "asc" } });
const late = async (personId: string, storage?: ReturnType<typeof memoryStorage>) =>
  (await erasureOverdue(db, personId, new Date(), storage))?.reason ?? null;

/** « Reporter dans la fiche »: the page holds the same values as the dossier. */
async function fillPage(personId: string, birthDate: string) {
  const data = { ...ADDRESS, ...PLACE, birthDate: new Date(`${birthDate}T00:00:00.000Z`) };
  await db.personSensitive.upsert({
    where: { personId },
    create: { personId, ...data },
    update: data,
  });
}

interface Options {
  birthDate?: string;
  minor?: boolean;
  submittedAt?: Date;
}

/** At « Création Gaia » with a complete dossier and a full page. */
async function withDossier(options: Options = {}) {
  const storage = memoryStorage();
  const birthDate = options.birthDate ?? ADULT;
  const arrival = await signedAtGaia(db, storage, actor, { ...options, birthDate });
  await fillPage(arrival.personId, birthDate);
  return { ...arrival, storage };
}

async function onPaper(birthDate = ADULT) {
  const arrival = await paperAtGaia(db, actor);
  await fillPage(arrival.personId, birthDate);
  return arrival;
}

/** NIVOL added with the setting ON, attestation not made yet: everything still there. */
async function waiting(options: Options = {}, announced = "ADDRESS_BIRTH_AND_CONTACTS") {
  const arrival = await withDossier(options);
  const nivol = arrivalNivol();
  await finalizeArrival(db, actor, arrival.candidacyId, nivol, announced);
  return { ...arrival, nivol };
}

/** Attestation filed too: everything is erased. */
async function erased(options: Options = {}) {
  const g = await waiting(options);
  const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
  expect(await page(g.personId)).toMatchObject(NO_BIRTH);
  return { ...g, documentId };
}

/** A minor whose address is erased and whose birth is kept. */
async function minorFiled() {
  const g = await waiting({ birthDate: MINOR, minor: true }, "ADDRESS");
  await completeAttestation(db, g.storage, actor, g.personId);
  return g;
}

const undo = async (g: { personId: string; candidacyId: string }) =>
  undoFinalize(db, actor, await factsOf(db, g.personId), {
    candidacyId: g.candidacyId,
    reason: "Erreur (fictif)",
  });

const again = async (personId: string, more: Partial<Record<string, string>> = {}) =>
  enterAddressAndBirthAgain(
    db,
    actor,
    await factsOf(db, personId),
    reenterSchema.parse({ personId, ...ADDRESS, ...PLACE, birthDate: ADULT, ...more }),
  );

/** She leaves, then a new application is opened. */
async function returned(personId: string) {
  await db.person.update({
    where: { id: personId },
    data: { status: "LEFT", leftAt: today },
  });
  const input = { personId, source: null, interest: null, note: null };
  return (await reengagePerson(db, actor, input)).candidacyId;
}

/** Every row that holds an address or a birth, as text. */
async function sensitiveRows(personId: string) {
  const rows = await db.$queryRaw<{ row: string }[]>`
    SELECT t::text AS row FROM person_sensitive t WHERE person_id = ${personId}
    UNION ALL SELECT t::text FROM dossier_submissions t WHERE person_id = ${personId} ORDER BY 1`;
  return rows.map((r) => r.row);
}
const erasureAudits = (personId: string) =>
  db.auditLog.count({ where: { entity: "SensitiveErasure", entityId: personId } });

async function textOf(storage: ReturnType<typeof memoryStorage>, documentId: string) {
  const { storageKey } = await db.document.findUniqueOrThrow({ where: { id: documentId } });
  const file = storage.files.get(storageKey);
  if (!file) throw new Error("file");
  return pdfText(file);
}

beforeAll(async () => {
  await seedDemo(db, { today: new Date("2026-11-06T00:00:00.000Z") });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("diamant");
  actor = loaded;
}, 180_000);

beforeEach(async () => {
  await setting("ON");
});

describe("OFF: nothing stored about an address or a birth changes", () => {
  it("NIVOL, attestation, undo, NIVOL again, corrected, departure and abandoned return", async () => {
    await setting("OFF");
    const g = await withDossier();
    const before = await sensitiveRows(g.personId);
    const same = async (step: string) => {
      expect(await sensitiveRows(g.personId), step).toEqual(before);
      expect(await erasureOverdue(db, g.personId), step).toBeNull();
    };
    expect(await erasureAnnouncement(db, g.personId)).toBe("NONE");
    const nivol = arrivalNivol();
    await finalizeArrival(db, actor, g.candidacyId, nivol);
    await same("NIVOL added");
    const first = await completeAttestation(db, g.storage, actor, g.personId);
    await same("attestation filed");
    expect(await attestationState(db, g.personId)).toBe("done");
    await undo(g);
    await same("undone");
    await finalizeArrival(db, actor, g.candidacyId, nivol);
    await same("NIVOL added again");
    const second = await completeAttestation(db, g.storage, actor, g.personId);
    await same("attestation filed again");
    expect(second.documentId).not.toBe(first.documentId);
    await db.person.update({ where: { id: g.personId }, data: { nivol: arrivalNivol() } });
    expect(await attestationState(db, g.personId)).toBe("pending");
    await completeAttestation(db, g.storage, actor, g.personId);
    await same("NIVOL corrected");
    await abandon(db, actor, await returned(g.personId), "FIRST_CONTACT");
    await same("returned, then abandoned");
    expect(await db.auditLog.count({ where: { entity: "SensitiveErasure" } })).toBe(0);
  });

  it("a paper file: the page stays byte for byte the same", async () => {
    await setting("OFF");
    const g = await onPaper();
    const before = await sensitiveRows(g.personId);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    await undo(g);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    expect(await sensitiveRows(g.personId)).toEqual(before);
  });

  it("integrated while OFF: turned ON later, completing the attestation erases nothing", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const before = await sensitiveRows(g.personId);
    await setting("ON");
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await sensitiveRows(g.personId)).toEqual(before);
  });

  it("set back to OFF before the attestation: filed, the mark waits, nothing is erased", async () => {
    const g = await waiting();
    const before = await sensitiveRows(g.personId);
    await setting("OFF");
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await sensitiveRows(g.personId)).toEqual(before);
    expect((await page(g.personId)).erasureDueAt).not.toBeNull();
    expect(await erasureOverdue(db, g.personId)).toBeNull();
  });
});

describe("the NIVOL is added", () => {
  it("adult: nothing goes with the NIVOL, everything goes with the filed attestation", async () => {
    const g = await waiting();
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
    expect((await page(g.personId)).erasureDueAt).not.toBeNull();
    expect(await late(g.personId)).toBe("ATTESTATION");

    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    expect(await page(g.personId)).toMatchObject({
      ...NO_ADDRESS,
      ...NO_BIRTH,
      erasureDueAt: null,
    });
    const { identity, contact } = await answersOf(g.submissionId);
    for (const key of ["birthDate", ...Object.keys(PLACE)])
      expect(identity).not.toHaveProperty(key);
    for (const key of Object.keys(ADDRESS)) expect(contact).not.toHaveProperty(key);
    expect(identity).toHaveProperty("firstName", "Lina");
    expect(contact).toHaveProperty("email");
    expect(await erasureAudits(g.personId)).toBe(1);
    expect(await erasureOverdue(db, g.personId)).toBeNull();
    expect(await attestationState(db, g.personId)).toBe("done");
    // The signed proof keeps the birth.
    const text = await textOf(g.storage, documentId);
    expect(text).toContain(g.nivol);
    expect(text).toContain("Naissanceville");
    expect(await attestationFiled(db, g.storage, g.personId)).toMatchObject({ documentId });
  });

  it("minor: the address goes, date and place of birth stay in both copies, with the mark", async () => {
    const g = await withDossier({ birthDate: MINOR, minor: true });
    expect(await erasureAnnouncement(db, g.personId)).toBe("ADDRESS");
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
    await completeAttestation(db, g.storage, actor, g.personId);
    const after = await page(g.personId);
    expect(after).toMatchObject({ ...NO_ADDRESS, ...PLACE, birthErasedAt: null });
    expect(iso(after.birthDate ?? new Date(0))).toBe(MINOR);
    expect(after.erasureDueAt).not.toBeNull();
    const { identity, contact } = await answersOf(g.submissionId);
    expect(identity).toMatchObject({ ...PLACE, birthDate: MINOR });
    expect(contact).not.toHaveProperty("street");
    // Waiting for 18 is not late.
    expect(await erasureOverdue(db, g.personId)).toBeNull();
  });

  it("without a dossier: in the same transaction as the NIVOL", async () => {
    const g = await onPaper();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    expect(await page(g.personId)).toMatchObject({
      ...NO_ADDRESS,
      ...NO_BIRTH,
      erasureDueAt: null,
    });
    // Rows written by one transaction carry the same transaction number.
    const [row] = await db.$queryRaw<{ same: boolean }[]>`
      SELECT p.xmin::text = s.xmin::text AS same FROM persons p
      JOIN person_sensitive s ON s.person_id = p.id WHERE p.id = ${g.personId}`;
    expect(row?.same).toBe(true);
  });

  it("without a dossier, a minor on paper keeps her birth", async () => {
    const g = await onPaper(MINOR);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...PLACE, birthErasedAt: null });
  });

  it("the track towards the PSE opens as before", async () => {
    const g = await onPaper();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    expect(await db.traineeTrack.count({ where: { personId: g.personId, endedOn: null } })).toBe(1);
  });

  it.each([
    ["ON, the form announced nothing", "ON", undefined],
    ["ON, the form announced a minor", "ON", "ADDRESS"],
    ["OFF, the form announced an erasure", "OFF", "ADDRESS_BIRTH_AND_CONTACTS"],
  ] as const)(
    "announced and real differ, %s: refused, nothing written",
    async (_n, value, said) => {
      await setting(value);
      const g = await onPaper();
      const before = await sensitiveRows(g.personId);
      await expect(finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said)).rejects.toThrow(
        CHANGED,
      );
      expect(await nivolOf(g.personId)).toBeNull();
      expect(await sensitiveRows(g.personId)).toEqual(before);
    },
  );

  it("one copy says minor, the page says adult: a form that announced an adult is refused", async () => {
    const g = await withDossier({ birthDate: MINOR, minor: true });
    await fillPage(g.personId, ADULT);
    await expect(
      finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS"),
    ).rejects.toThrow(CHANGED);
  });

  it.each([
    ["an unsent draft", "DRAFT", true],
    ["another dossier", "VOID", false],
  ] as const)(
    "a birth nobody can read in %s: announced, the NIVOL is added, nothing goes, and callers know where",
    async (_n, status, unreadableDraft) => {
      const g = await onPaper();
      await db.dossierSubmission.create({
        data: {
          personId: g.personId,
          status,
          schemaVersion: 4,
          data: { identity: { birthDate: "0201" } },
        },
      });
      expect(await erasureAnnouncement(db, g.personId)).toBe("UNREADABLE");
      await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "UNREADABLE");
      expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
      expect(await erasureOverdue(db, g.personId)).toEqual({
        reason: "UNREADABLE",
        unreadableDraft,
        address: true,
        birth: true,
        contacts: true,
      });
    },
  );
});

describe("the storage fails", () => {
  it("storage down: the NIVOL stays, nothing is erased, and it can be done later", async () => {
    const g = await waiting();
    const before = await sensitiveRows(g.personId);
    const down = { ...g.storage, put: () => Promise.reject(new Error("panne (test)")) };
    await expect(completeAttestation(db, down, actor, g.personId)).rejects.toThrow(
      /Compléter l'attestation/,
    );
    expect(await nivolOf(g.personId)).toBe(g.nivol);
    expect(await sensitiveRows(g.personId)).toEqual(before);
    expect(await attestationState(db, g.personId)).toBe("pending");
    expect(await late(g.personId)).toBe("ATTESTATION");

    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it.each([
    ["is not there", () => Promise.reject(new Error("absent (test)"))],
    ["is another file", () => Promise.resolve(Buffer.from("%PDF autre"))],
  ])("the file just stored %s when read back: no attestation, no erasure", async (_n, get) => {
    const g = await waiting();
    const before = await sensitiveRows(g.personId);
    const documents = await attestations(g.personId);
    const files = new Set(g.storage.files.keys());
    const broken = {
      ...g.storage,
      get: (key: string) => (files.has(key) ? g.storage.get(key) : get()),
    };
    await expect(completeAttestation(db, broken, actor, g.personId)).rejects.toThrow(
      /Compléter l'attestation/,
    );
    expect(await sensitiveRows(g.personId)).toEqual(before);
    expect(await attestations(g.personId)).toEqual(documents);
    expect(new Set(g.storage.files.keys())).toEqual(files);
    expect(await attestationState(db, g.personId)).toBe("pending");
  });

  it("OFF: a file that cannot be read back does not stop the attestation, as before", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const files = new Set(g.storage.files.keys());
    const broken = {
      ...g.storage,
      get: (key: string) =>
        files.has(key) ? g.storage.get(key) : Promise.reject(new Error("absent (test)")),
    };
    await completeAttestation(db, broken, actor, g.personId);
    expect(await attestationState(db, g.personId)).toBe("done");
  });

  it("file missing from storage: an attestation already recorded does not erase", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    await setting("ON");
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { erasureDueAt: new Date() },
    });
    const { storageKey } = await db.document.findUniqueOrThrow({ where: { id: documentId } });
    g.storage.files.delete(storageKey);
    const filed = await attestationFiled(db, g.storage, g.personId);
    expect(filed).toBeNull();
    const outcome = await withAudit(db, { userId: null, label: "Test" }, (tx, audit) =>
      eraseIfReady(tx, audit, g.personId, filed, new Date()),
    );
    expect(outcome).toEqual({ status: "WAITING", reason: "ATTESTATION" });
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
  });
});

describe("state of the attestation and of the Gaia block", () => {
  const later = new Date(Date.now() + 30 * DAY);
  const block = async (personId: string) =>
    gaiaBlock(db, actor, personId, await factsOf(db, personId), later);

  it("undone, then the same NIVOL again: pending, not done", async () => {
    await setting("OFF");
    const g = await withDossier();
    const nivol = arrivalNivol();
    await finalizeArrival(db, actor, g.candidacyId, nivol);
    await completeAttestation(db, g.storage, actor, g.personId);
    await undo(g);
    await finalizeArrival(db, actor, g.candidacyId, nivol);
    expect(await attestationState(db, g.personId)).toBe("pending");
  });

  it("a NIVOL corrected after the erasure is not pending, and is never made again", async () => {
    const g = await erased();
    await db.person.update({ where: { id: g.personId }, data: { nivol: arrivalNivol() } });
    expect(await attestationState(db, g.personId)).toBe("kept");
    const documents = await attestations(g.personId);
    const files = [...g.storage.files.keys()];
    await expect(completeAttestation(db, g.storage, actor, g.personId)).rejects.toThrow(
      /naissance est effacée/,
    );
    expect(await attestations(g.personId)).toEqual(documents);
    expect([...g.storage.files.keys()]).toEqual(files);
  });

  it("a minor's NIVOL corrected: her birth is still there, the attestation is made again", async () => {
    const g = await minorFiled();
    const corrected = arrivalNivol();
    await db.person.update({ where: { id: g.personId }, data: { nivol: corrected } });
    expect(await attestationState(db, g.personId)).toBe("pending");
    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    const text = await textOf(g.storage, documentId);
    expect(text).toContain(corrected);
    expect(text).toContain("Naissanceville");
  });

  it("the Gaia block stays after 7 days while something is pending, then leaves", async () => {
    const g = await waiting();
    expect(await block(g.personId)).toMatchObject({
      candidacyId: g.candidacyId,
      canUndo: false,
      attestation: "pending",
      erasure: { reason: "ATTESTATION" },
    });
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await block(g.personId)).toBeNull();
  });

  it("the Gaia block stays for an erasure alone, not beside a new application", async () => {
    const g = await onPaper();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { city: "Villefictive", erasureDueAt: new Date() },
    });
    expect(await block(g.personId)).toMatchObject({
      attestation: "none",
      erasure: { reason: "READY" },
      canReenter: false,
    });
    await db.candidacy.create({ data: { personId: g.personId, stage: "FIRST_CONTACT" } });
    expect(await block(g.personId)).toBeNull();
  });
});

describe("undone, typed again", () => {
  it("minor: allowed after the erasure, mark removed, nothing to type before starting again", async () => {
    const g = await minorFiled();
    await undo(g);
    expect(await nivolOf(g.personId)).toBeNull();
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...PLACE, erasureDueAt: null });
    // Her address is gone, her birth stays: nothing to announce.
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "NONE");
    await completeAttestation(db, g.storage, actor, g.personId);
  });

  it("undone while the attestation waits: the mark goes, the values are still there", async () => {
    const g = await waiting();
    await undo(g);
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE, erasureDueAt: null });
  });

  it.each(["ON", "OFF"] as const)(
    "setting %s: finalising is refused until the birth is typed again",
    async (value) => {
      const g = await erased();
      await undo(g);
      expect(await page(g.personId)).toMatchObject({ ...NO_BIRTH, erasureDueAt: null });
      await setting(value);
      const said = value === "ON" ? "ADDRESS_AND_BIRTH" : "NONE";
      await expect(
        finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "NONE"),
      ).rejects.toThrow(TYPE_AGAIN);
      expect(await nivolOf(g.personId)).toBeNull();
      await again(g.personId);
      await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said);
    },
  );

  it("typed again, finalised with the same NIVOL, erased again, new attestation with the birth", async () => {
    const g = await erased();
    await undo(g);
    await again(g.personId, { birthCity: "Autreville" });
    expect(await page(g.personId)).toMatchObject({
      ...ADDRESS,
      ...PLACE,
      birthCity: "Autreville",
      addressErasedAt: null,
      birthErasedAt: null,
    });
    expect((await answersOf(g.submissionId)).identity).toMatchObject({
      birthDate: ADULT,
      birthCity: "Autreville",
    });
    await finalizeArrival(db, actor, g.candidacyId, g.nivol, "ADDRESS_AND_BIRTH");
    expect(await attestationState(db, g.personId)).toBe("pending");
    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    expect(documentId).not.toBe(g.documentId);
    const text = await textOf(g.storage, documentId);
    expect(text).toContain("Autreville");
    expect(text).toContain(g.nivol);
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
    expect((await answersOf(g.submissionId)).identity).not.toHaveProperty("birthDate");
    expect(await erasureAudits(g.personId)).toBe(2);
  });

  it("no value, erased or typed again, is in the audit", async () => {
    const g = await erased();
    await undo(g);
    await again(g.personId, { birthCity: "Autreville" });
    const rows = await db.auditLog.findMany({
      where: { entity: { in: ["PersonSensitive", "DossierSubmission", "SensitiveErasure"] } },
      select: { oldValue: true, newValue: true },
    });
    const text = JSON.stringify(rows);
    for (const value of ["Autreville", "Naissanceville", "12 allée des Essais", ADULT])
      expect(text.includes(value)).toBe(false);
  });

  it("is refused to a volunteer, to somebody not erased, and without an open application", async () => {
    const g = await erased();
    await expect(again(g.personId)).rejects.toThrow(/intégration annulée/);
    const other = await withDossier();
    await expect(again(other.personId)).rejects.toThrow(/intégration annulée/);
    await undo(g);
    await abandon(db, actor, g.candidacyId, "GAIA");
    await expect(again(g.personId)).rejects.toThrow(/intégration annulée/);
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it("a typing mistake never turns a known minor into an adult", async () => {
    const g = await minorFiled();
    await undo(g);
    await expect(again(g.personId)).rejects.toThrow(/mineure/);
    expect(iso((await page(g.personId)).birthDate ?? new Date(0))).toBe(MINOR);
    await again(g.personId, { birthDate: MINOR });
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, addressErasedAt: null });
  });
});

describe("returning after an erasure", () => {
  it("new dossier: marked, filed, erased", async () => {
    const g = await erased();
    const candidacyId = await returned(g.personId);
    const submissionId = await signedDossier(db, g.storage, actor, g.personId, {
      birthDate: ADULT,
    });
    await countersignDossier(db, g.storage, actor, submissionId);
    await toGaia(db, actor, candidacyId);
    await finalizeArrival(db, actor, candidacyId, g.nivol, "ADDRESS_BIRTH_AND_CONTACTS");
    expect((await answersOf(submissionId)).identity).toHaveProperty("birthDate");
    await completeAttestation(db, g.storage, actor, g.personId);
    expect((await answersOf(submissionId)).identity).not.toHaveProperty("birthDate");
    expect((await answersOf(submissionId)).contact).not.toHaveProperty("street");
  });

  it("no new dossier, NIVOL kept: she comes back without typing anything again", async () => {
    const g = await erased();
    const candidacyId = await returned(g.personId);
    await toGaia(db, actor, candidacyId);
    expect(await erasureAnnouncement(db, g.personId)).toBe("NONE");
    await finalizeArrival(db, actor, candidacyId, g.nivol, "NONE");
    expect(await attestationState(db, g.personId)).toBe("done");
    expect(await erasureOverdue(db, g.personId)).toBeNull();
  });
});

describe("traps of the signature", () => {
  it("a former minor whose birth is erased keeps the parent, in the status and in the resend", async () => {
    const g = await erased({ birthDate: FORMER_MINOR, minor: true, submittedAt: SIXTY_DAYS_AGO });
    const status = await signatureStatus(db, g.personId);
    expect(status).toMatchObject({ minor: true, status: "COMPLETE" });
    expect(status?.parentSignedAt).not.toBeNull();
    const mail = inbox("smtp");
    await resendFinalMail(db, g.storage, mail, actor, g.submissionId);
    expect(mail.sent[0]?.to).toContain(PARENT_EMAIL);
  });

  it("an adult whose birth is erased has no parent", async () => {
    const g = await erased();
    expect(await signatureStatus(db, g.personId)).toMatchObject({ minor: false });
  });

  it("the preview of an erased dossier is refused and points to the signed PDF", async () => {
    const g = await erased();
    for (const key of ["dossier", "charte", "aptitude"] as const)
      await expect(previewDocument(db, g.submissionId, key)).rejects.toThrow(/PDF signé/);
    await undo(g);
    await again(g.personId);
    expect((await previewDocument(db, g.submissionId, "aptitude")).bytes.length).toBeGreaterThan(0);
    // The two others print the person to notify, who does not come back.
    for (const key of ["dossier", "charte"] as const)
      await expect(previewDocument(db, g.submissionId, key)).rejects.toThrow(/PDF signé/);
  });

  it("a minor: only the address is erased, the preview is refused all the same", async () => {
    const g = await minorFiled();
    await expect(previewDocument(db, g.submissionId, "dossier")).rejects.toThrow(/PDF signé/);
  });
});

describe("two connections at the same time", () => {
  /** Runs `during` once, when the new file is stored: the PDF is made, no lock is held yet. */
  function interrupted(storage: ReturnType<typeof memoryStorage>, during: () => Promise<unknown>) {
    let started = false;
    const put: typeof storage.put = async (key, body, type) => {
      await storage.put(key, body, type);
      if (started) return;
      started = true;
      await during();
    };
    return { ...storage, put };
  }

  it("signature first: the attestation is filed, the erasure waits for the new dossier", async () => {
    const g = await waiting();
    const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
    const before = await answersOf(newer);
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await late(g.personId)).toBe("DOSSIER_IN_PROGRESS");
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
    expect(await answersOf(newer)).toEqual(before);
    // Countersigned later: its own attestation is asked, then everything goes.
    await countersignDossier(db, g.storage, actor, newer);
    expect(await attestationState(db, g.personId)).toBe("pending");
    await completeAttestation(db, g.storage, actor, g.personId);
    expect((await answersOf(newer)).identity).not.toHaveProperty("birthDate");
  });

  it("a countersignature that holds its dossier: no deadlock, the erasure leaves", async () => {
    const g = await waiting();
    const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
    await db.$transaction(async (tx) => {
      await tx.dossierSubmission.update({ where: { id: newer }, data: { signedAt: new Date() } });
      await completeAttestation(db, g.storage, actor, g.personId);
      // What the countersignature needs next: the row of the person.
      await tx.$queryRaw`SELECT id FROM persons WHERE id = ${g.personId} FOR KEY SHARE`;
    });
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
  });

  it("erasure first: a link asked meanwhile waits for its end", async () => {
    const g = await waiting();
    const order: string[] = [];
    let link: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await completeAttestation(tx, g.storage, actor, g.personId);
      link = db.dossierLink
        .create({
          data: {
            personId: g.personId,
            tokenHash: `t${g.personId}`,
            expiresAt: new Date(Date.now() + DAY),
          },
        })
        .then(() => void order.push("link"));
      await new Promise((resolve) => setTimeout(resolve, 200));
      order.push("erased");
    });
    await link;
    expect(order).toEqual(["erased", "link"]);
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it("two attestations: the second refuses, archives nothing and leaves no file", async () => {
    const g = await waiting();
    const files = g.storage.files.size;
    const slow = interrupted(g.storage, () =>
      completeAttestation(db, g.storage, actor, g.personId),
    );
    await expect(completeAttestation(db, slow, actor, g.personId)).rejects.toThrow(
      /déjà complétée/,
    );
    const all = await attestations(g.personId);
    expect(all).toHaveLength(2);
    expect(all.filter((d) => d.archivedAt === null)).toHaveLength(1);
    expect(g.storage.files.size).toBe(files + 1);
    expect(await attestationState(db, g.personId)).toBe("done");
  });

  it("two attestations at the very same moment: one wins", async () => {
    const g = await waiting();
    const results = await Promise.allSettled([
      completeAttestation(db, g.storage, actor, g.personId),
      completeAttestation(db, g.storage, actor, g.personId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await attestations(g.personId)).filter((d) => !d.archivedAt)).toHaveLength(1);
    expect(await erasureAudits(g.personId)).toBe(1);
  });

  it("undone while the attestation is made: nothing filed for a removed NIVOL, nothing erased", async () => {
    const g = await waiting();
    const documents = await attestations(g.personId);
    const files = g.storage.files.size;
    const slow = interrupted(g.storage, () => undo(g));
    await expect(completeAttestation(db, slow, actor, g.personId)).rejects.toThrow(
      /a changé entre-temps/,
    );
    expect(await nivolOf(g.personId)).toBeNull();
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE, erasureDueAt: null });
    expect(await attestations(g.personId)).toEqual(documents);
    expect(g.storage.files.size).toBe(files);
  });

  it("undo and attestation at the very same moment: whoever is first, the state is coherent", async () => {
    for (let i = 0; i < 3; i += 1) {
      const g = await waiting();
      const [made, undone] = await Promise.allSettled([
        completeAttestation(db, g.storage, actor, g.personId),
        undo(g),
      ]);
      expect(undone.status).toBe("fulfilled");
      const { birthDate, erasureDueAt } = await page(g.personId);
      expect(erasureDueAt).toBeNull();
      expect(birthDate === null).toBe(made.status === "fulfilled");
      expect(await attestationFiled(db, g.storage, g.personId)).toBeNull();
    }
  });

  it("typed again while a late attestation is made: the older values are never filed", async () => {
    const g = await waiting();
    const slow = interrupted(g.storage, async () => {
      await completeAttestation(db, g.storage, actor, g.personId);
      await undo(g);
      await again(g.personId, { birthCity: "Autreville" });
      await finalizeArrival(db, actor, g.candidacyId, g.nivol, "ADDRESS_AND_BIRTH");
    });
    await expect(completeAttestation(db, slow, actor, g.personId)).rejects.toThrow(
      /a changé entre-temps/,
    );
    expect(await page(g.personId)).toMatchObject({ birthCity: "Autreville" });
  });

  it("purged while the attestation is made: refused, no file left", async () => {
    const g = await waiting();
    const slow = interrupted(g.storage, () =>
      purgePeople(db, g.storage, actor, {
        personIds: [g.personId],
        early: { reason: "Demande (fictive)" },
      }),
    );
    const before = new Set(g.storage.files.keys());
    await expect(completeAttestation(db, slow, actor, g.personId)).rejects.toThrow(
      /a changé entre-temps/,
    );
    expect(await db.person.count({ where: { id: g.personId } })).toBe(0);
    expect(await db.document.count({ where: { personId: g.personId } })).toBe(0);
    expect([...g.storage.files.keys()].filter((k) => !before.has(k))).toEqual([]);
  });

  it("the track is locked last: while it waits, the erasure is already done", async () => {
    const g = await onPaper();
    // Locked by the erasure alone: the check of the announcement only reads it.
    const old = await db.dossierSubmission.create({
      data: { personId: g.personId, status: "VOID", schemaVersion: 4, data: { contact: ADDRESS } },
    });
    let running: Promise<unknown> | undefined;
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`track:${g.personId}`}))`;
      running = finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
      await new Promise((resolve) => setTimeout(resolve, 500));
      const free = await tx.$queryRaw<unknown[]>`
        SELECT id FROM dossier_submissions WHERE id = ${old.id} FOR UPDATE SKIP LOCKED`;
      expect(free).toEqual([]);
      expect(await page(g.personId)).toMatchObject(ADDRESS);
    });
    await running;
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it("an application abandoned while the NIVOL is added: one of them wins, no deadlock", async () => {
    for (let i = 0; i < 5; i += 1) {
      const g = await onPaper();
      await db.person.update({ where: { id: g.personId }, data: { nivol: arrivalNivol() } });
      const results = await Promise.allSettled([
        finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH"),
        abandon(db, actor, g.candidacyId, "GAIA"),
      ]);
      const refused = results.flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));
      expect(refused).toHaveLength(1);
      expect(refused[0]).toContain("La candidature a changé entre-temps");
    }
  });
});

// ---------------------------------------------------------------------------
// Reviews A and B
// ---------------------------------------------------------------------------

/** Runs `start` while `hold` has done its work and not committed; `check` looks before the commit. */
async function during(
  hold: (tx: Db) => Promise<unknown>,
  start: () => Promise<unknown>,
  check: () => Promise<unknown> = () => Promise.resolve(),
) {
  let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
  await db.$transaction(
    async (tx) => {
      await hold(tx as Db);
      running = Promise.allSettled([start()]);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await check();
    },
    { timeout: 20_000 },
  );
  const [result] = (await running) ?? [];
  if (!result) throw new Error("not started");
  return result;
}
const reasonOf = (r: PromiseSettledResult<unknown>) =>
  r.status === "rejected" ? String(r.reason) : null;

const erase = async (personId: string, storage: ReturnType<typeof memoryStorage>) => {
  const filed = await attestationFiled(db, storage, personId);
  return withAudit(db, { userId: null, label: "Test" }, (tx, audit) =>
    eraseIfReady(tx, audit, personId, filed, new Date()),
  );
};
const setAnswers = (id: string, data: object) =>
  db.dossierSubmission.update({ where: { id }, data: { data } });
/** The dossier as stored, without its date of birth. */
async function withoutBirth(submissionId: string) {
  const data = await answersOf(submissionId);
  const { birthDate: _gone, ...identity } = data.identity as Record<string, unknown>;
  await setAnswers(submissionId, { ...data, identity });
}
const byHand = (personId: string, storage: ReturnType<typeof memoryStorage>) => {
  const storageKey = `documents/main-${personId}.pdf`;
  const body = Buffer.from("%PDF signé à la main");
  storage.files.set(storageKey, body);
  return db.document.create({
    data: {
      personId,
      kind: "APTITUDE",
      copy: "UL",
      storageKey,
      fileName: "FICTIF.pdf",
      mimeType: "application/pdf",
      sizeBytes: body.length,
      sha256: createHash("sha256").update(body).digest("hex"),
    },
  });
};
/** Integrated while the setting was OFF: nothing marked, everything still there. */
async function before(paper = false) {
  await setting("OFF");
  const g = paper
    ? { ...(await onPaper()), storage: memoryStorage(), submissionId: "" }
    : await withDossier();
  await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
  if (!paper) await completeAttestation(db, g.storage, actor, g.personId);
  await setting("ON");
  return g;
}

describe("review A: nothing is lost", () => {
  /** The connection drops right after the COMMIT; `after` says if later calls work. */
  const dropped = (after: "works" | "down") => {
    let lost = false;
    return new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "$transaction") return Reflect.get(target, key, receiver) as unknown;
        return async (...args: Parameters<typeof db.$transaction>) => {
          if (lost && after === "down") throw new Error("connexion perdue (test)");
          const result = await (target.$transaction as (...a: unknown[]) => Promise<unknown>)(
            ...args,
          );
          if (lost) return result;
          lost = true;
          throw new Error("connexion perdue (test)");
        };
      },
    });
  };

  it.each(["works", "down"] as const)(
    "A1: connection lost after the COMMIT, then the base %s: the filed PDF is kept",
    async (after) => {
      const g = await waiting();
      await expect(
        completeAttestation(dropped(after), g.storage, actor, g.personId),
      ).rejects.toThrow(/connexion perdue/);
      expect(await page(g.personId)).toMatchObject(NO_BIRTH);
      expect(await attestationFiled(db, g.storage, g.personId)).not.toBeNull();
    },
  );

  it("A1: the same for a countersignature", async () => {
    const g = await onPaper();
    const storage = memoryStorage();
    const submissionId = await signedDossier(db, storage, actor, g.personId, { birthDate: ADULT });
    await expect(
      countersignDossier(dropped("works"), storage, actor, submissionId),
    ).rejects.toThrow(/connexion perdue/);
    const documents = await db.document.findMany({ where: { submissionId } });
    expect(documents).toHaveLength(4);
    for (const d of documents) expect(storage.files.has(d.storageKey)).toBe(true);
  });

  it.each([
    ["the dossier has no date, the page has one", withoutBirth],
    [
      "the identity is refused by the schema",
      async (id: string) => {
        const data = await answersOf(id);
        await setAnswers(id, { ...data, identity: { ...data.identity, civility: 12 } });
      },
    ],
  ])("A2: %s: nothing filed, nothing erased, its own reason", async (_n, spoil) => {
    const g = await waiting();
    await spoil(g.submissionId);
    const rows = await sensitiveRows(g.personId);
    const documents = await attestations(g.personId);
    const files = g.storage.files.size;
    await expect(completeAttestation(db, g.storage, actor, g.personId)).rejects.toThrow(
      /pas de date de naissance lisible/,
    );
    expect(await sensitiveRows(g.personId)).toEqual(rows);
    expect(await attestations(g.personId)).toEqual(documents);
    expect(g.storage.files.size).toBe(files);
    expect(await attestationState(db, g.personId)).toBe("noBirth");
    expect(await late(g.personId)).toBe("ATTESTATION_BIRTH");
  });

  it("A2: an attestation without a birth, filed while OFF, never erases", async () => {
    await setting("OFF");
    const g = await withDossier();
    await withoutBirth(g.submissionId);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    await completeAttestation(db, g.storage, actor, g.personId);
    await setting("ON");
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { erasureDueAt: new Date() },
    });
    expect(await erase(g.personId, g.storage)).toEqual({
      status: "WAITING",
      reason: "ATTESTATION_BIRTH",
    });
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
  });

  it("A2: a wrong minor birth written after the erasure never makes « kept » pending", async () => {
    const g = await erased();
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { birthDate: new Date(`${MINOR}T00:00:00.000Z`), erasureDueAt: new Date() },
    });
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: false });
    await db.person.update({ where: { id: g.personId }, data: { nivol: arrivalNivol() } });
    expect(await attestationState(db, g.personId)).toBe("kept");
    const documents = await attestations(g.personId);
    await expect(completeAttestation(db, g.storage, actor, g.personId)).rejects.toThrow(
      /ancien numéro/,
    );
    expect(await attestations(g.personId)).toEqual(documents);
  });

  /** She comes back, types a new dossier (countersigned or not), then gives up. */
  it.each(["with a complete dossier", "on paper"])(
    "A3: integrated before ON (%s), return abandoned: only what it brought goes",
    async (how) => {
      const g = await before(how === "on paper");
      const candidacyId = await returned(g.personId);
      const rows = await sensitiveRows(g.personId);
      const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
      await countersignDossier(db, g.storage, actor, newer);
      const stage = (await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } })).stage;
      await abandon(db, actor, candidacyId, stage);
      expect(await late(g.personId)).toBe("ATTESTATION");
      await completeAttestation(db, g.storage, actor, g.personId);

      const { identity, contact } = await answersOf(newer);
      expect(identity).not.toHaveProperty("birthDate");
      expect(contact).not.toHaveProperty("street");
      const after = await page(g.personId);
      expect(after).toMatchObject({
        ...ADDRESS,
        ...PLACE,
        addressErasedAt: null,
        birthErasedAt: null,
        erasureDueAt: null,
      });
      if (g.submissionId) {
        const [old] = rows.filter((r) => r.includes(g.submissionId));
        expect(await sensitiveRows(g.personId)).toContain(old);
      }
      expect(await erasureOverdue(db, g.personId)).toBeNull();
      expect(await attestationState(db, g.personId)).toBe("done");
    },
  );

  it("A3: an abandoned return that brought nothing marks nobody", async () => {
    const g = await before();
    const rows = await sensitiveRows(g.personId);
    await abandon(db, actor, await returned(g.personId), "FIRST_CONTACT");
    expect(await sensitiveRows(g.personId)).toEqual(rows);
    // Without a NIVOL: never.
    const candidate = await onPaper();
    await abandon(db, actor, candidate.candidacyId, "GAIA");
    expect((await page(candidate.personId)).erasureDueAt).toBeNull();
  });

  /** Returned with a new sent dossier, then abandoned: marked for that dossier only. */
  async function abandonedReturn() {
    const g = await before(true);
    const candidacyId = await returned(g.personId);
    const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
    await db.signature.deleteMany({ where: { submissionId: newer } });
    await db.dossierSubmission.update({
      where: { id: newer },
      data: { status: "SUBMITTED", signedAt: null },
    });
    const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
    await abandon(db, actor, candidacyId, stage);
    expect((await page(g.personId)).erasureDueAt).not.toBeNull();
    return { ...g, candidacyId, newer, stage };
  }

  it("A3: taken up again, the mark goes with it: the old page is never erased by it", async () => {
    const g = await abandonedReturn();
    await changeStage(db, actor, {
      candidacyId: g.candidacyId,
      expectedStage: "ABANDONED",
      toStage: g.stage,
      note: null,
      abandonReason: null,
      nextAction: null,
      followUpAt: null,
    });
    expect((await page(g.personId)).erasureDueAt).toBeNull();
  });

  it("A3: a NIVOL added later replaces the narrow mark: then everything is owed", async () => {
    const g = await abandonedReturn();
    const narrow = (await page(g.personId)).erasureDueAt;
    await withAudit(db, { userId: null, label: "Test" }, (tx, audit) =>
      markForErasure(tx, audit, g.personId, new Date()),
    );
    expect((await page(g.personId)).erasureDueAt).not.toEqual(narrow);
    await setDossierAside(db, actor, await factsOf(db, g.personId), {
      submissionId: g.newer,
      confirmed: true,
    });
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it("A3: sent and never signed, then filed: that dossier goes, the old page stays", async () => {
    const g = await abandonedReturn();
    expect(await late(g.personId)).toBe("DOSSIER_IN_PROGRESS");
    await setDossierAside(db, actor, await factsOf(db, g.personId), {
      submissionId: g.newer,
      confirmed: true,
    });
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
    expect((await answersOf(g.newer)).identity).not.toHaveProperty("birthDate");
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE, birthErasedAt: null });
  });

  it("A3: a minor's return: the brought birth waits for her 18 years, her page is not touched", async () => {
    const g = await before(true);
    await fillPage(g.personId, MINOR);
    const candidacyId = await returned(g.personId);
    const newer = await signedDossier(db, g.storage, actor, g.personId, {
      birthDate: MINOR,
      minor: true,
    });
    await countersignDossier(db, g.storage, actor, newer);
    const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
    await abandon(db, actor, candidacyId, stage);
    await completeAttestation(db, g.storage, actor, g.personId);
    expect((await answersOf(newer)).contact).not.toHaveProperty("street");
    expect((await answersOf(newer)).identity).toHaveProperty("birthDate", MINOR);
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
    expect(await late(g.personId, g.storage)).toBeNull();
  });

  it.each(["OFF", "ON"] as const)(
    "A4, setting %s: a certificate filed by hand counts as done and is never archived",
    async (value) => {
      const g = await withDossier();
      await setting(value);
      const said = value === "ON" ? "ADDRESS_BIRTH_AND_CONTACTS" : "NONE";
      await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said);
      expect(await attestationState(db, g.personId)).toBe("pending");
      const hand = await byHand(g.personId, g.storage);
      expect(await attestationState(db, g.personId)).toBe("done");
      await expect(completeAttestation(db, g.storage, actor, g.personId)).rejects.toThrow(
        /déjà complétée/,
      );
      const kept = () => db.document.findUniqueOrThrow({ where: { id: hand.id } });
      expect((await kept()).archivedAt).toBeNull();
      await undo(g);
      expect((await kept()).archivedAt).toBeNull();
    },
  );

  it("A4: read back, the certificate filed by hand lets the erasure go", async () => {
    const g = await waiting();
    await byHand(g.personId, g.storage);
    expect(await late(g.personId, g.storage)).toBe("READY");
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
  });

  it("A6: the setting is read once per transaction", async () => {
    const queries: string[] = [];
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error("url");
    const watched = createDb(url, { onQuery: (q) => queries.push(q) });
    try {
      const reads = () =>
        queries.splice(0).filter((q) => /FROM "?(public"?\."?)?settings/i.test(q));
      const g = await onPaper();
      await finalizeArrival(watched, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
      expect(reads()).toHaveLength(1);
      const other = await waiting();
      queries.length = 0;
      await completeAttestation(watched, other.storage, actor, other.personId);
      // One for the names of the unit, before the transaction.
      expect(reads().filter((q) => q.includes("FOR SHARE"))).toHaveLength(1);
    } finally {
      await watched.$disconnect();
    }
  });
});

describe("review B: the path", () => {
  it("I1: undone before any erasure, the address and birth can be corrected", async () => {
    const g = await waiting();
    expect(await reentryOpen(db, g.personId)).toBe(false);
    await undo(g);
    expect(await reentryOpen(db, g.personId)).toBe(true);
    expect(await gaiaBlock(db, actor, g.personId, await factsOf(db, g.personId))).toMatchObject({
      stage: "GAIA",
      canReenter: true,
    });
    await again(g.personId, { birthCity: "Autreville" });
    // A second mistake is corrected the same way.
    await again(g.personId, { birthCity: "Troisville" });
    expect(await page(g.personId)).toMatchObject({ birthCity: "Troisville" });
    expect((await answersOf(g.submissionId)).identity).toHaveProperty("birthCity", "Troisville");
  });

  it("I1: OFF too, after an undo; never for an application that was not undone", async () => {
    await setting("OFF");
    const g = await withDossier();
    await expect(again(g.personId)).rejects.toThrow(/intégration annulée/);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    await undo(g);
    await again(g.personId, { birthCity: "Autreville" });
    expect(await page(g.personId)).toMatchObject({ birthCity: "Autreville" });
  });

  it.each([
    ["a minor becomes an adult", MINOR, ADULT],
    ["an adult becomes a minor", ADULT, MINOR],
    ["erased as an adult, now a minor", null, MINOR],
  ] as const)("I1: %s: asked first, written once confirmed", async (_n, was, typed) => {
    const g = was === null ? await erased() : await onPaper(was);
    if (was !== null) {
      await finalizeArrival(
        db,
        actor,
        g.candidacyId,
        arrivalNivol(),
        was === MINOR ? "ADDRESS" : "ADDRESS_AND_BIRTH",
      );
      await undo(g);
      await fillPage(g.personId, was);
    } else await undo(g);
    const rows = await sensitiveRows(g.personId);
    await expect(again(g.personId, { birthDate: typed })).rejects.toMatchObject({
      code: "MINORITY_TO_CONFIRM",
    });
    expect(await sensitiveRows(g.personId)).toEqual(rows);
    await enterAddressAndBirthAgain(
      db,
      actor,
      await factsOf(db, g.personId),
      reenterSchema.parse({
        personId: g.personId,
        ...ADDRESS,
        ...PLACE,
        birthDate: typed,
        confirmed: true,
      }),
    );
    expect(iso((await page(g.personId)).birthDate ?? new Date(0))).toBe(typed);
  });

  it.each(["OFF", "ON"] as const)(
    "I2, setting %s: X, undone, Y, undone, birth corrected, X: a new attestation with the right birth",
    async (value) => {
      const g = await withDossier();
      await setting(value);
      const [x, y] = [arrivalNivol(), arrivalNivol()];
      // Her person to notify goes the first time, and nothing asks for one again.
      let said = value === "ON" ? "ADDRESS_BIRTH_AND_CONTACTS" : "NONE";
      const integrate = async (nivol: string) => {
        await finalizeArrival(db, actor, g.candidacyId, nivol, said);
        expect(await attestationState(db, g.personId)).toBe("pending");
        if (value === "ON") said = "ADDRESS_AND_BIRTH";
        return completeAttestation(db, g.storage, actor, g.personId);
      };
      const [original] = await attestations(g.personId);
      const active = async () =>
        (await attestations(g.personId)).filter((d) => !d.archivedAt).map((d) => d.id);
      for (const nivol of [x, x, y]) {
        await integrate(nivol);
        await undo(g);
        // The version signed without a NIVOL, never one of the others.
        expect(await active()).toEqual([original?.id]);
        await again(g.personId, { birthCity: "Autreville" });
      }
      const { documentId } = await integrate(x);
      const text = await textOf(g.storage, documentId);
      expect(text).toContain("Autreville");
      expect(text).toContain(x);
    },
  );

  /** Integrated on paper with a dossier sent on line and never signed. */
  async function sentNeverSigned(options: Options = {}) {
    const birthDate = options.birthDate ?? ADULT;
    const g = await onPaper(birthDate);
    const storage = memoryStorage();
    const submissionId = await signedDossier(db, storage, actor, g.personId, {
      ...options,
      birthDate,
    });
    await db.signature.deleteMany({ where: { submissionId } });
    await db.dossierSubmission.update({
      where: { id: submissionId },
      data: { status: "SUBMITTED", signedAt: null },
    });
    return { ...g, submissionId };
  }
  const aside = async (g: { personId: string; submissionId: string }, confirmed = true) =>
    setDossierAside(db, actor, await factsOf(db, g.personId), {
      submissionId: g.submissionId,
      confirmed,
    });

  it("I3: « Classer ce dossier » lets the erasure go on, the answers are not touched by it", async () => {
    const g = await sentNeverSigned();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
    expect(await late(g.personId)).toBe("DOSSIER_IN_PROGRESS");
    const answers = await answersOf(g.submissionId);
    await expect(aside(g, false)).rejects.toThrow(/Confirme/);
    await aside(g);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: g.submissionId } });
    expect(row.status).toBe("VOID");
    expect(row.data).toEqual(answers);
    expect(
      await db.auditLog.count({
        where: { entity: "DossierSubmission", entityId: g.submissionId, field: "status" },
      }),
    ).toBeGreaterThan(0);
    expect(await late(g.personId)).toBe("READY");
    expect(await erase(g.personId, memoryStorage())).toMatchObject({ status: "DONE", birth: true });
  });

  it("I3: refused OFF, with an open application, for another person, signed or not sent", async () => {
    const g = await sentNeverSigned();
    // Open application.
    await expect(aside(g)).rejects.toThrow(/aucun effacement/);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
    await setting("OFF");
    await expect(aside(g)).rejects.toThrow(/aucun effacement/);
    await setting("ON");
    const other = await sentNeverSigned();
    await expect(aside({ personId: g.personId, submissionId: other.submissionId })).rejects.toThrow(
      /déjà signé ou classé/,
    );
    for (const status of ["SIGNED", "COMPLETE", "DRAFT"] as const) {
      const h = await sentNeverSigned();
      await finalizeArrival(db, actor, h.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
      await db.dossierSubmission.update({ where: { id: h.submissionId }, data: { status } });
      await expect(aside(h)).rejects.toThrow();
      expect(
        (await db.dossierSubmission.findUniqueOrThrow({ where: { id: h.submissionId } })).status,
      ).toBe(status);
    }
  });

  it("I3: one signature is enough to refuse", async () => {
    const g = await sentNeverSigned();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
    await db.signature.create({
      data: {
        submissionId: g.submissionId,
        signerRole: "VOLUNTEER",
        signerName: "Lina Fictif",
        typedName: "Lina Fictif",
        method: "DOSSIER_LINK",
        signedAt: new Date(),
      },
    });
    await expect(aside(g)).rejects.toThrow(/déjà signé ou classé/);
  });

  it("I3: a signature that arrives after the filing is refused", async () => {
    // A minor: the first of two signatures does not change the status by itself.
    const g = await sentNeverSigned({ birthDate: MINOR, minor: true });
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
    const facts = await factsOf(db, g.personId);
    const result = await during(
      (tx) => setDossierAside(tx, actor, facts, { submissionId: g.submissionId, confirmed: true }),
      () =>
        signAsParty(db, memoryStorage(), {
          submissionId: g.submissionId,
          role: "VOLUNTEER",
          verification: { kind: "link" },
          signature: { kind: "drawn", png: new Uint8Array(fakeSignature()) },
          userAgent: null,
          ip: null,
        }),
    );
    expect(reasonOf(result)).toMatch(/changé d'état/);
    expect(await db.signature.count({ where: { submissionId: g.submissionId } })).toBe(0);
  });

  it("I4: without a finished application, the block shows what is pending", async () => {
    const block = async (personId: string) =>
      gaiaBlock(db, actor, personId, await factsOf(db, personId));
    const g = await waiting();
    await db.candidacy.deleteMany({ where: { personId: g.personId } });
    expect(await block(g.personId)).toMatchObject({
      candidacyId: null,
      closedAt: null,
      canUndo: false,
      attestation: "pending",
      erasure: { reason: "ATTESTATION" },
    });
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await block(g.personId)).toBeNull();
  });

  it("M1: « Corriger le NIVOL » never gives one to a candidate", async () => {
    const g = await onPaper();
    await expect(
      correctPersonNivol(db, actor, {
        personId: g.personId,
        nivol: arrivalNivol(),
        reason: "Erreur (fictif)",
      }),
    ).rejects.toThrow(/n'a pas encore de NIVOL/);
    expect(await nivolOf(g.personId)).toBeNull();
  });

  it("M2: the file of a filed attestation is lost: its own reason, and it can be made again", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    await setting("ON");
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { erasureDueAt: new Date() },
    });
    expect(await late(g.personId, g.storage)).toBe("READY");
    const { storageKey } = await db.document.findUniqueOrThrow({ where: { id: documentId } });
    g.storage.files.delete(storageKey);
    expect(await late(g.personId, g.storage)).toBe("ATTESTATION_FILE");
    expect(
      await gaiaBlock(db, actor, g.personId, await factsOf(db, g.personId), new Date(), g.storage),
    ).toMatchObject({ attestation: "pending", erasure: { reason: "ATTESTATION_FILE" } });
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await page(g.personId)).toMatchObject(NO_BIRTH);
  });

  it("M3: a parent's signature always means minor, whatever the birth typed since", async () => {
    const g = await minorFiled();
    await undo(g);
    await enterAddressAndBirthAgain(
      db,
      actor,
      await factsOf(db, g.personId),
      reenterSchema.parse({
        personId: g.personId,
        ...ADDRESS,
        ...PLACE,
        birthDate: ADULT,
        confirmed: true,
      }),
    );
    expect(await signatureStatus(db, g.personId)).toMatchObject({ minor: true });
    const mail = inbox("smtp");
    await resendFinalMail(db, g.storage, mail, actor, g.submissionId);
    expect(mail.sent[0]?.to).toContain(PARENT_EMAIL);
  });

  it.each([
    ["nothing", {}, "NONE"],
    ["an address", { city: "Villefictive" }, "ADDRESS"],
    ["a birth", { birthDate: new Date("1990-05-04T00:00:00.000Z") }, "BIRTH"],
    ["a minor's birth", { birthDate: new Date(`${MINOR}T00:00:00.000Z`) }, "NONE"],
  ])("M4: %s held: only that is announced", async (_n, held, said) => {
    const g = await paperAtGaia(db, actor);
    await db.personSensitive.upsert({
      where: { personId: g.personId },
      create: { personId: g.personId, ...held },
      update: held,
    });
    expect(await erasureAnnouncement(db, g.personId)).toBe(said);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said);
  });

  it("M5: on site, a link that no longer works is not sent back to the unit", async () => {
    const g = await onPaper();
    await createDossierLink(db, actor, { personId: g.personId });
    await db.dossierLink.updateMany({
      where: { personId: g.personId },
      data: { expiresAt: new Date(Date.now() - DAY) },
    });
    const draft = await db.dossierSubmission.findFirstOrThrow({ where: { personId: g.personId } });
    await expect(saveDraft(db, draft.id, {})).rejects.toThrow(/Contacte l'unité locale/);
    await expect(
      saveDraft(db, draft.id, {}, { userId: actor.userId, label: "Sur place" }),
    ).rejects.toThrow(/^Ce dossier n'est plus ouvert\. Rouvre-le sur place\.$/);
  });

  it("« kept » counts as filed: returning with new data, she does not wait for ever", async () => {
    const g = await erased();
    const candidacyId = await returned(g.personId);
    await fillPage(g.personId, ADULT);
    await toGaia(db, actor, candidacyId);
    await finalizeArrival(db, actor, candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    expect(await attestationState(db, g.personId)).toBe("kept");
    expect(await late(g.personId, g.storage)).toBe("READY");
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });
});

describe("scoped re-reviews of A and B", () => {
  const signed = (personId: string) => attestations(personId).then((d) => d.map((x) => x.id));
  const active = async (personId: string) =>
    (await attestations(personId)).filter((d) => !d.archivedAt).map((d) => d.id);
  const mark = async (personId: string) => (await page(personId)).erasureDueAt;
  const block = async (personId: string, storage: ReturnType<typeof memoryStorage>) =>
    gaiaBlock(db, actor, personId, await factsOf(db, personId), new Date(), storage);

  it.each(["OFF", "ON"] as const)(
    "N1, setting %s: filed by hand before the NIVOL, it proves nothing and is never archived",
    async (value) => {
      const g = await withDossier();
      const hand = await byHand(g.personId, g.storage);
      await setting(value);
      const said = value === "ON" ? "ADDRESS_BIRTH_AND_CONTACTS" : "NONE";
      const nivol = arrivalNivol();
      await finalizeArrival(db, actor, g.candidacyId, nivol, said);
      expect(await attestationState(db, g.personId)).toBe("pending");
      expect(await attestationFiled(db, g.storage, g.personId)).toBeNull();
      const rows = await sensitiveRows(g.personId);
      expect(await erase(g.personId, g.storage)).toEqual({
        status: "WAITING",
        reason: value === "ON" ? "ATTESTATION" : "OFF",
      });
      expect(await sensitiveRows(g.personId)).toEqual(rows);
      const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
      expect(await textOf(g.storage, documentId)).toContain(nivol);
      expect(await active(g.personId)).toEqual(expect.arrayContaining([hand.id, documentId]));
      expect(await block(g.personId, g.storage)).toMatchObject({
        attestation: "done",
        attestationByHand: false,
      });
    },
  );

  it("N1: filed by hand after the NIVOL, the block knows it; the NIVOL corrected: pending again", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    await byHand(g.personId, g.storage);
    expect(await block(g.personId, g.storage)).toMatchObject({
      attestation: "done",
      attestationByHand: true,
    });
    await correctPersonNivol(db, actor, {
      personId: g.personId,
      nivol: arrivalNivol(),
      reason: "Erreur (fictif)",
    });
    expect(await attestationState(db, g.personId)).toBe("pending");
  });

  it("N1: filed by hand for an earlier dossier, it proves nothing for the new one", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const hand = await byHand(g.personId, g.storage);
    const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
    await countersignDossier(db, g.storage, actor, newer);
    // The countersignature replaces it; taken out of the archives, it is still too old.
    await db.document.update({ where: { id: hand.id }, data: { archivedAt: null } });
    expect(await attestationState(db, g.personId)).toBe("pending");
  });

  it("N1: erased with a certificate filed by hand, NIVOL corrected: it still counts", async () => {
    const g = await waiting();
    const hand = await byHand(g.personId, g.storage);
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
    await correctPersonNivol(db, actor, {
      personId: g.personId,
      nivol: arrivalNivol(),
      reason: "Erreur (fictif)",
    });
    expect(await attestationState(db, g.personId)).toBe("kept");
    expect(await attestationFiled(db, g.storage, g.personId)).toMatchObject({
      documentId: hand.id,
    });
  });

  /** Marked for everything (attestation pending), then `since` happens without touching the mark. */
  async function staleMark(since: "open" | "abandoned" | "finished") {
    const g = await waiting();
    await db.document.deleteMany({ where: { personId: g.personId } });
    await db.dossierSubmission.deleteMany({ where: { personId: g.personId } });
    const stage = since === "open" ? "FIRST_CONTACT" : since === "abandoned" ? "ABANDONED" : "DONE";
    await db.candidacy.create({
      data: {
        personId: g.personId,
        stage,
        ...(since === "open" ? {} : { closedAt: new Date(Date.now() + 5) }),
        ...(since === "abandoned" ? { abandonReason: "OTHER" } : {}),
      },
    });
    return g;
  }

  it.each(["open", "abandoned", "finished"] as const)(
    "N2: a mark older than an application (%s) covers nothing",
    async (since) => {
      const g = await staleMark(since);
      expect(await late(g.personId, g.storage)).toBeNull();
      const outcome = await erase(g.personId, g.storage);
      if (since === "open") expect(outcome).toMatchObject({ status: "WAITING" });
      else expect(outcome).toMatchObject({ address: false, birth: false });
      expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
    },
  );

  it("N2: abandoned, the old mark is replaced: only what the return brought goes", async () => {
    const g = await waiting();
    const old = await mark(g.personId);
    const before = await answersOf(g.submissionId);
    const candidacyId = await returned(g.personId);
    const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
    await countersignDossier(db, g.storage, actor, newer);
    const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
    await abandon(db, actor, candidacyId, stage);
    const { closedAt } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
    expect(await mark(g.personId)).toEqual(closedAt);
    expect(await mark(g.personId)).not.toEqual(old);
    await completeAttestation(db, g.storage, actor, g.personId);
    expect((await answersOf(newer)).identity).not.toHaveProperty("birthDate");
    expect(await answersOf(g.submissionId)).toEqual(before);
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
  });

  it("N2: abandoned a second time, the mark of the first one stays", async () => {
    const g = await before(true);
    const leave = async () => {
      const candidacyId = await returned(g.personId);
      const newer = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
      await countersignDossier(db, g.storage, actor, newer);
      const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
      await abandon(db, actor, candidacyId, stage);
    };
    await leave();
    const first = await mark(g.personId);
    expect(first).not.toBeNull();
    await leave();
    expect(await mark(g.personId)).toEqual(first);
  });

  it("N2: finished again while ON, everything is owed once more", async () => {
    const g = await waiting();
    const old = await mark(g.personId);
    const candidacyId = await returned(g.personId);
    await toGaia(db, actor, candidacyId);
    await finalizeArrival(db, actor, candidacyId, g.nivol, "ADDRESS_BIRTH_AND_CONTACTS");
    expect(await mark(g.personId)).not.toEqual(old);
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await page(g.personId)).toMatchObject({ ...NO_ADDRESS, ...NO_BIRTH });
  });

  it("N3: a signature whose COMMIT is still running is waited for, its image stays", async () => {
    const g = await onPaper();
    const storage = memoryStorage();
    const submissionId = await signedDossier(db, storage, actor, g.personId, { birthDate: ADULT });
    await db.signature.deleteMany({ where: { submissionId } });
    await db.dossierSubmission.update({
      where: { id: submissionId },
      data: { status: "SUBMITTED", signedAt: null },
    });
    storage.files.clear();
    let committed: Promise<unknown> = Promise.resolve();
    // The client gives up once everything is written; the server commits a little later.
    const cut = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "$transaction") return Reflect.get(target, key, receiver) as unknown;
        return (work: (tx: unknown) => Promise<unknown>, options?: object) =>
          new Promise((resolve, reject) => {
            const first = committed;
            committed = target.$transaction(
              async (tx) => {
                const result = await work(tx);
                if (storage.files.size === 1 && !given) {
                  given = true;
                  reject(new Error("connexion perdue (test)"));
                  await new Promise((r) => setTimeout(r, 600));
                }
                return result;
              },
              { ...options, timeout: 20_000 },
            );
            committed.then(resolve, reject);
            pending.push(first, committed);
          });
      },
    });
    let given = false;
    const pending: Promise<unknown>[] = [];
    await expect(
      signAsParty(cut, storage, {
        submissionId,
        role: "VOLUNTEER",
        verification: { kind: "link" },
        signature: { kind: "drawn", png: new Uint8Array(fakeSignature()) },
        userAgent: null,
        ip: null,
      }),
    ).rejects.toThrow(/connexion perdue/);
    await Promise.all(pending);
    const [row] = await db.signature.findMany({ where: { submissionId } });
    expect(row?.imageKey && storage.files.has(row.imageKey)).toBe(true);
  });

  it("N4: NIVOL given to an open application while OFF, abandoned under ON: nobody is marked", async () => {
    const g = await withDossier();
    await setting("OFF");
    await db.person.update({ where: { id: g.personId }, data: { nivol: arrivalNivol() } });
    await setting("ON");
    const rows = await sensitiveRows(g.personId);
    await abandon(db, actor, g.candidacyId, "GAIA");
    expect(await sensitiveRows(g.personId)).toEqual(rows);
    expect(await mark(g.personId)).toBeNull();
  });

  it.each(["OFF", "ON"] as const)(
    "B1, setting %s: X, left, back without a dossier, X, undone, birth corrected, X: a new attestation",
    async (value) => {
      const g = await withDossier();
      await setting(value);
      const said = value === "ON" ? "ADDRESS_BIRTH_AND_CONTACTS" : "NONE";
      const [original] = await signed(g.personId);
      const x = arrivalNivol();
      await finalizeArrival(db, actor, g.candidacyId, x, said);
      await completeAttestation(db, g.storage, actor, g.personId);
      const hand = await byHand(g.personId, g.storage);
      const candidacyId = await returned(g.personId);
      await toGaia(db, actor, candidacyId);
      // Nothing is held any more once erased.
      await finalizeArrival(db, actor, candidacyId, x, "NONE");
      expect(await attestationState(db, g.personId)).toBe("done");
      await undo({ personId: g.personId, candidacyId });
      expect((await active(g.personId)).sort()).toEqual([original, hand.id].sort());
      await again(g.personId, { birthCity: "Autreville" });
      await finalizeArrival(
        db,
        actor,
        candidacyId,
        x,
        value === "ON" ? "ADDRESS_AND_BIRTH" : "NONE",
      );
      expect(await attestationState(db, g.personId)).toBe("pending");
      const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
      expect(await textOf(g.storage, documentId)).toContain("Autreville");
    },
  );

  it("B2: the file of the attestation is lost, the one filed by hand counts", async () => {
    await setting("OFF");
    const g = await withDossier();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    const { documentId } = await completeAttestation(db, g.storage, actor, g.personId);
    const hand = await byHand(g.personId, g.storage);
    await setting("ON");
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { erasureDueAt: new Date() },
    });
    expect(await attestationFiled(db, g.storage, g.personId)).toMatchObject({ documentId });
    const lost = await db.document.findUniqueOrThrow({ where: { id: documentId } });
    g.storage.files.delete(lost.storageKey);
    expect(await attestationFiled(db, g.storage, g.personId)).toMatchObject({
      documentId: hand.id,
    });
    expect(await late(g.personId, g.storage)).toBe("READY");
    expect(await block(g.personId, g.storage)).toMatchObject({ attestation: "done" });
    expect(await erase(g.personId, g.storage)).toMatchObject({ status: "DONE", birth: true });
  });

  it.each(["OFF", "ON", "by hand"])(
    "B3, %s: already completed, it says so and changes nothing",
    async (how) => {
      if (how !== "ON") await setting("OFF");
      const g = await withDossier();
      const said = how === "ON" ? "ADDRESS_BIRTH_AND_CONTACTS" : "NONE";
      await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said);
      if (how === "by hand") await byHand(g.personId, g.storage);
      else await completeAttestation(db, g.storage, actor, g.personId);
      const documents = await attestations(g.personId);
      const files = g.storage.files.size;
      await expect(completeAttestation(db, g.storage, actor, g.personId)).rejects.toThrow(
        /^L'attestation est déjà complétée\.$/,
      );
      expect(await attestations(g.personId)).toEqual(documents);
      expect(g.storage.files.size).toBe(files);
    },
  );
});

describe("really at the same time", () => {
  /**
   * The attestation is stopped in the middle of its transaction (somebody holds
   * the document it is about to archive), and `start` arrives.
   */
  async function inTheMiddle(
    g: Awaited<ReturnType<typeof waiting>>,
    start: () => Promise<unknown>,
  ) {
    const [previous] = (await attestations(g.personId)).filter((d) => !d.archivedAt);
    let made: Promise<PromiseSettledResult<unknown>[]> | undefined;
    const second = await during(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${previous?.id} FOR UPDATE`;
        made = Promise.allSettled([completeAttestation(db, g.storage, actor, g.personId)]);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      },
      start,
      async () => {
        expect(await nivolOf(g.personId)).toBe(g.nivol);
      },
    );
    const [first] = (await made) ?? [];
    return { first: first && reasonOf(first), second: reasonOf(second) };
  }

  it("an undo that arrives during the erasure waits for its end", async () => {
    const g = await waiting();
    expect(await inTheMiddle(g, () => undo(g))).toEqual({ first: null, second: null });
    expect(await nivolOf(g.personId)).toBeNull();
    expect(await page(g.personId)).toMatchObject({ ...NO_BIRTH, erasureDueAt: null });
    expect(await reentryOpen(db, g.personId)).toBe(true);
  });

  it("a purge that arrives during the erasure waits for its end, and takes the new file", async () => {
    const g = await waiting();
    const purge = () =>
      purgePeople(db, g.storage, actor, {
        personIds: [g.personId],
        early: { reason: "Demande (fictive)" },
      });
    expect(await inTheMiddle(g, purge)).toEqual({ first: null, second: null });
    expect(await db.person.count({ where: { id: g.personId } })).toBe(0);
    expect(g.storage.files.size).toBe(0);
  });

  it("a signature that holds its dossier: the erasure does not wait for it and leaves", async () => {
    const g = await waiting();
    const order: string[] = [];
    await createDossierLink(db, actor, { personId: g.personId });
    const newer = await db.dossierSubmission.findFirstOrThrow({
      where: { personId: g.personId, status: "DRAFT" },
    });
    const complete = await db.dossierSubmission.findUniqueOrThrow({
      where: { id: g.submissionId },
    });
    await setAnswers(newer.id, complete.data as object);
    await db.dossierSubmission.update({
      where: { id: newer.id },
      data: { status: "SUBMITTED", submittedAt: new Date() },
    });
    const held = await during(
      (tx) =>
        signAsParty(tx, memoryStorage(), {
          submissionId: newer.id,
          role: "VOLUNTEER",
          verification: { kind: "link" },
          signature: { kind: "drawn", png: new Uint8Array(fakeSignature()) },
          userAgent: null,
          ip: null,
        }),
      async () => {
        await completeAttestation(db, g.storage, actor, g.personId);
        order.push("attestation");
      },
      () => Promise.resolve(order.push("signature")),
    );
    expect(order).toEqual(["attestation", "signature"]);
    expect(reasonOf(held)).toBeNull();
    expect((await answersOf(newer.id)).identity).toHaveProperty("birthDate");
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, ...PLACE });
  });

  it("typed again while the application is being abandoned: refused, nothing written", async () => {
    const g = await erased();
    await undo(g);
    // ON, abandoning locks the person too: OFF, only the application protects.
    await setting("OFF");
    const rows = await sensitiveRows(g.personId);
    const result = await during(
      (tx) => abandon(tx, actor, g.candidacyId, "GAIA"),
      () => again(g.personId),
    );
    expect(reasonOf(result)).toMatch(/intégration annulée/);
    expect(await sensitiveRows(g.personId)).toEqual(rows);
  });

  it("M6: a purge against the NIVOL, a link, a countersignature, an abandon: never a deadlock", async () => {
    const purge = (g: { personId: string }, storage = memoryStorage()) =>
      purgePeople(db, storage, actor, {
        personIds: [g.personId],
        early: { reason: "Demande (fictive)" },
      });
    for (let i = 0; i < 4; i += 1) {
      const [a, b, c, d] = [await onPaper(), await onPaper(), await onPaper(), await onPaper()];
      const signed = await signedDossier(db, memoryStorage(), actor, c.personId, {
        birthDate: ADULT,
      }).catch(() => "");
      const storage = memoryStorage();
      const results = await Promise.allSettled([
        finalizeArrival(db, actor, a.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS"),
        purge(a),
        createDossierLink(db, actor, { personId: b.personId }),
        purge(b),
        countersignDossier(db, storage, actor, signed),
        purge(c),
        abandon(db, actor, d.candidacyId, "GAIA"),
        purge(d),
      ]);
      const text = results.map((r) => (r.status === "rejected" ? String(r.reason) : "")).join();
      expect(text).not.toMatch(/deadlock|40P01/i);
      for (const k of [1, 3, 5, 7]) expect(results[k]?.status).toBe("fulfilled");
    }
  });

  it.each(["a link", "a countersignature", "an abandon", "a sending"])(
    "M6: %s waits behind the application before it locks anything",
    async (what) => {
      const g = await onPaper();
      const storage = memoryStorage();
      let start: () => Promise<unknown> = () =>
        createDossierLink(db, actor, { personId: g.personId });
      if (what === "a countersignature") {
        const id = await signedDossier(db, storage, actor, g.personId, { birthDate: ADULT });
        start = () => countersignDossier(db, storage, actor, id);
      } else if (what === "an abandon") {
        start = () => abandon(db, actor, g.candidacyId, "GAIA");
      } else if (what === "a sending") {
        await createDossierLink(db, actor, { personId: g.personId });
        const { id } = await db.dossierSubmission.findFirstOrThrow({
          where: { personId: g.personId },
        });
        start = () => submitDraft(db, { submissionId: id, now: new Date(), structure: "UL" });
      }
      const free: unknown[] = [];
      const result = await during(
        (tx) => tx.$queryRaw`SELECT id FROM candidacies WHERE id = ${g.candidacyId} FOR UPDATE`,
        start,
        async () => {
          const held = () => db.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_locks
              WHERE locktype = 'advisory' AND granted
                AND objid::bigint = (hashtext(${`followup:${g.personId}`})::bigint & 4294967295)`;
          // The PDFs are made first: on a busy machine, that takes a while.
          let rows = await held();
          for (let i = 0; i < 50 && rows[0]?.n === 0; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            rows = await held();
          }
          free.push(rows);
        },
      );
      // It took the follow-up lock and stopped at the application.
      expect(free).toEqual([[{ n: 1 }]]);
      expect(reasonOf(result)).toBeNull();
    },
  );

  it("M6: the purge waits behind the follow-ups and the application, without holding the person", async () => {
    const g = await onPaper();
    let free: unknown[] = [];
    const result = await during(
      (tx) => tx.$queryRaw`SELECT id FROM candidacies WHERE id = ${g.candidacyId} FOR UPDATE`,
      () =>
        purgePeople(db, memoryStorage(), actor, {
          personIds: [g.personId],
          early: { reason: "Demande (fictive)" },
        }),
      async () => {
        free = await db.$queryRaw`
          SELECT id FROM persons WHERE id = ${g.personId} FOR UPDATE SKIP LOCKED`;
      },
    );
    expect(free).toHaveLength(1);
    expect(reasonOf(result)).toBeNull();
  });
});
