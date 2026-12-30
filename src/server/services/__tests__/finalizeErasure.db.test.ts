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
  signatureStatus,
} from "@/server/dossier/signing";
import type { Actor } from "@/server/policy/types";
import { eraseIfReady, erasureAnnouncement, erasureOverdue } from "@/server/sensitive";
import { reengagePerson } from "@/server/services/candidacies";
import { enterAddressAndBirthAgain, gaiaBlock, undoFinalize } from "@/server/services/gaia";
import { purgePeople } from "@/server/services/purge";
import { memoryStorage } from "@/server/storage/memory";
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
const late = async (personId: string) => (await erasureOverdue(db, personId))?.reason ?? null;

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
async function waiting(options: Options = {}, announced = "ADDRESS_AND_BIRTH") {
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
    ["OFF, the form announced an erasure", "OFF", "ADDRESS_AND_BIRTH"],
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
      finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH"),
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
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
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
      await expect(finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), said)).rejects.toThrow(
        TYPE_AGAIN,
      );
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
    await finalizeArrival(db, actor, candidacyId, g.nivol, "ADDRESS_AND_BIRTH");
    expect((await answersOf(submissionId)).identity).toHaveProperty("birthDate");
    await completeAttestation(db, g.storage, actor, g.personId);
    expect((await answersOf(submissionId)).identity).not.toHaveProperty("birthDate");
    expect((await answersOf(submissionId)).contact).not.toHaveProperty("street");
  });

  it("no new dossier, NIVOL kept: she comes back without typing anything again", async () => {
    const g = await erased();
    const candidacyId = await returned(g.personId);
    await toGaia(db, actor, candidacyId);
    await finalizeArrival(db, actor, candidacyId, g.nivol, "ADDRESS_AND_BIRTH");
    expect(await attestationState(db, g.personId)).toBe("done");
    expect(await erasureOverdue(db, g.personId)).toBeNull();
  });

  it("application abandoned: marked with a NIVOL, not without, and nothing goes at once", async () => {
    const g = await onPaper();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    const candidacyId = await returned(g.personId);
    await db.personSensitive.update({
      where: { personId: g.personId },
      data: { city: "Villefictive" },
    });
    await abandon(db, actor, candidacyId, "FIRST_CONTACT");
    expect(await page(g.personId)).toMatchObject({ city: "Villefictive" });
    expect((await page(g.personId)).erasureDueAt).not.toBeNull();
    expect(await late(g.personId)).toBe("READY");

    const candidate = await onPaper();
    await abandon(db, actor, candidate.candidacyId, "GAIA");
    expect((await page(candidate.personId)).erasureDueAt).toBeNull();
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
      /naissance est effacée/,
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
