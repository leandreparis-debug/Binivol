import { beforeEach, describe, expect, it } from "vitest";
import { createDb } from "@/server/db";
import { erasureOverdue, overdueErasures } from "@/server/sensitive";
import { memoryStorage } from "@/server/storage/memory";
import {
  addDossier,
  dossierAnswers,
  filedDossier,
  LONG_AGO,
  setErasure,
  volunteer,
} from "@/test/db/erasures";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

/** « À corriger » asks about everybody who carries a mark at once (ADR-084). */
const db = getTestDb();
const now = new Date("2027-01-02T10:00:00.000Z");
const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
const MINOR = "2010-05-04";
let storage = memoryStorage();

const marked = (options: Parameters<typeof volunteer>[1] = {}) =>
  volunteer(db, { mark: at("2026-12-01"), ...options });
const application = (
  personId: string,
  stage: "FIRST_CONTACT" | "DONE" | "ABANDONED",
  createdAt: Date,
  closedAt: Date | null = null,
) =>
  db.candidacy.create({
    data: {
      personId,
      stage,
      createdAt,
      closedAt,
      ...(stage === "ABANDONED" ? { abandonReason: "OTHER" as const } : {}),
    },
  });
const link = (personId: string, expiresAt: Date) =>
  db.dossierLink.create({ data: { personId, tokenHash: `lien-${personId}`, expiresAt } });
const byHand = (personId: string, createdAt: Date) => {
  const storageKey = `documents/main-${personId}.pdf`;
  return db.document.create({
    data: {
      personId,
      kind: "APTITUDE",
      copy: "UL",
      storageKey,
      fileName: "attestation.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1,
      sha256: "0".repeat(64),
      createdAt,
    },
  });
};
const nivolAdded = (personId: string, day: Date) =>
  db.auditLog.create({
    data: {
      action: "UPDATE",
      entity: "Person",
      entityId: personId,
      field: "nivol",
      newValue: "ajouté",
      actorLabel: "CLI",
      at: day,
    },
  });

/** Not from the clock of the test: « late » compares these dates with the last task. */
async function settled(personId: string, documentAt = LONG_AGO) {
  await db.dossierSubmission.updateMany({ where: { personId }, data: { updatedAt: LONG_AGO } });
  await db.document.updateMany({ where: { personId }, data: { createdAt: documentAt } });
  return personId;
}

/** One person per situation, and the reason expected. Null: nothing is overdue. */
const CASES: Record<string, { make: () => Promise<string>; reason: string | null }> = {
  "nothing missing": { make: () => marked(), reason: "LATE" },
  "marked since the last task": { make: () => marked({ mark: now }), reason: "READY" },
  "a minor, address still there": { make: () => marked({ birth: MINOR }), reason: "LATE" },
  "a minor waiting for 18": {
    make: async () => {
      const id = await marked({ birth: MINOR });
      await db.personSensitive.update({
        where: { personId: id },
        data: {
          street: null,
          addressComplement: null,
          postalCode: null,
          city: null,
          country: null,
          addressErasedAt: LONG_AGO,
        },
      });
      return id;
    },
    reason: null,
  },
  "attestation never made": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "COMPLETE");
      return id;
    },
    reason: "ATTESTATION",
  },
  "attestation filed": {
    make: async () => {
      const id = await marked();
      await filedDossier(db, storage, id);
      return settled(id);
    },
    reason: "LATE",
  },
  "attestation filed since the last task": {
    make: async () => {
      const id = await marked();
      await filedDossier(db, storage, id);
      return settled(id, now);
    },
    reason: "READY",
  },
  "its file is lost": {
    make: async () => {
      const id = await marked();
      storage.files.delete((await filedDossier(db, storage, id)).storageKey);
      return id;
    },
    reason: "ATTESTATION_FILE",
  },
  "filed by hand after the NIVOL": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "COMPLETE", dossierAnswers(null));
      await nivolAdded(id, at("2026-11-01"));
      await byHand(id, at("2026-11-02"));
      return id;
    },
    reason: "ATTESTATION_FILE",
  },
  "filed by hand before the NIVOL": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "COMPLETE");
      await nivolAdded(id, at("2026-11-01"));
      await nivolAdded(id, at("2026-11-05"));
      await byHand(id, at("2026-11-02"));
      return id;
    },
    reason: "ATTESTATION",
  },
  "signed without a birth": {
    make: async () => {
      const id = await marked();
      await filedDossier(db, storage, id, dossierAnswers(null));
      return id;
    },
    reason: "ATTESTATION_BIRTH",
  },
  "the birth of the attestation was erased": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "COMPLETE", dossierAnswers(null));
      await db.auditLog.create({
        data: {
          action: "UPDATE",
          entity: "SensitiveErasure",
          entityId: id,
          field: "erased",
          newValue: ["adresse", "naissance"],
          actorLabel: "CLI",
        },
      });
      return id;
    },
    reason: "ATTESTATION",
  },
  "unreadable, in a dossier set aside": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "VOID", dossierAnswers("04/05/1990"));
      return id;
    },
    reason: "UNREADABLE",
  },
  "no birth anywhere, a parent authorised": {
    make: () => marked({ birth: null }),
    reason: "BIRTH_UNKNOWN",
  },
  "no birth anywhere, a parent signed": {
    make: async () => {
      const id = await marked({ birth: null });
      await db.personSensitive.update({
        where: { personId: id },
        data: { parentalAuthorization: null },
      });
      const { id: submissionId } = await addDossier(db, id, "VOID", dossierAnswers(null));
      await db.signature.create({
        data: {
          submissionId,
          signerRole: "PARENT",
          signerName: "Dominique Fictif",
          typedName: "Dominique Fictif",
          method: "DOSSIER_LINK",
          signedAt: LONG_AGO,
          documentHashes: {},
        },
      });
      return id;
    },
    reason: "BIRTH_UNKNOWN",
  },
  "no birth anywhere, nothing about a parent": {
    make: async () => {
      const id = await marked({ birth: null });
      await db.personSensitive.update({
        where: { personId: id },
        data: { parentalAuthorization: false },
      });
      return id;
    },
    reason: "LATE",
  },
  "her birth erased, the address typed again": {
    make: async () => {
      const id = await marked({ birth: null });
      await db.personSensitive.update({
        where: { personId: id },
        data: { birthErasedAt: LONG_AGO },
      });
      return id;
    },
    reason: "LATE",
  },
  "sent, signed by nobody": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "SUBMITTED");
      return id;
    },
    reason: "DOSSIER_IN_PROGRESS",
  },
  "a draft whose link works": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "DRAFT");
      await link(id, at("2027-01-05"));
      return id;
    },
    reason: "DOSSIER_IN_PROGRESS",
  },
  "an unreadable draft whose link has expired": {
    make: async () => {
      const id = await marked();
      await addDossier(db, id, "DRAFT", dossierAnswers("19"));
      await link(id, at("2026-12-20"));
      return id;
    },
    reason: "UNREADABLE",
  },
  "no NIVOL": {
    make: () => marked({ nivol: null, person: { status: "CANDIDATE" } }),
    reason: "NO_NIVOL",
  },
  "an application opened since": {
    make: async () => {
      const id = await marked();
      await application(id, "FIRST_CONTACT", at("2026-12-10"));
      return id;
    },
    reason: null,
  },
  "an abandoned return, which brought a dossier": {
    make: async () => {
      const id = await marked();
      await application(id, "ABANDONED", at("2026-11-01"), at("2026-12-01"));
      const { id: brought } = await addDossier(db, id, "VOID");
      await db.dossierSubmission.update({
        where: { id: brought },
        data: { createdAt: at("2026-11-10") },
      });
      return settled(id);
    },
    reason: "LATE",
  },
  "an abandoned return, which brought nothing": {
    make: async () => {
      const id = await marked();
      await application(id, "ABANDONED", at("2026-11-01"), at("2026-12-01"));
      return id;
    },
    reason: null,
  },
  "nothing left": {
    make: async () => {
      const id = await marked();
      await db.personSensitive.deleteMany({ where: { personId: id } });
      await db.emergencyContact.deleteMany({ where: { personId: id } });
      await db.personSensitive.create({ data: { personId: id, erasureDueAt: LONG_AGO } });
      return id;
    },
    reason: null,
  },
};

beforeEach(async () => {
  await resetDatabase(db);
  await setErasure(db, "ON");
  await db.setting.updateMany({ data: { updatedAt: LONG_AGO } });
  await db.jobRun.create({
    data: { job: "daily", status: "DONE", day: new Date("2027-01-01T00:00:00.000Z") },
  });
  storage = memoryStorage();
});

describe("everybody at once", () => {
  it("each situation keeps its own reason, whoever is asked about at the same time", async () => {
    const ids: Record<string, string> = {};
    for (const [name, { make }] of Object.entries(CASES)) ids[name] = await make();
    const unmarked = await volunteer(db);
    const all = await overdueErasures(db, [...Object.values(ids), unmarked], now, storage);
    const said = (id: string) => all.get(id)?.reason ?? null;
    expect(Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, said(id)]))).toEqual(
      Object.fromEntries(Object.entries(CASES).map(([name, { reason }]) => [name, reason])),
    );
    expect(all.has(unmarked)).toBe(false);
    for (const id of Object.values(ids))
      expect(all.get(id) ?? null).toEqual(await erasureOverdue(db, id, now, storage));
    expect(all.get(ids["a minor, address still there"] ?? "")).toMatchObject({
      address: true,
      birth: false,
    });
    expect(all.get(ids["an unreadable draft whose link has expired"] ?? "")).toMatchObject({
      unreadableDraft: true,
    });
  });

  it("as many queries for 1, 10 or 30 people, minors included; none while OFF", async () => {
    const people: string[] = [];
    while (people.length < 30)
      for (const { make } of Object.values(CASES)) people.push(await make());
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    const count = async (ids: string[]) => {
      queries.length = 0;
      await overdueErasures(counted, ids, now, storage);
      return queries.length;
    };
    try {
      const one = await count(people.slice(0, 1));
      expect(one).toBeLessThanOrEqual(13);
      expect(await count(people.slice(0, 10))).toBe(one);
      expect(await count(people.slice(0, 30))).toBe(one);
      await setErasure(db, "OFF");
      expect(await count(people)).toBe(1);
      expect(queries[0]).toContain('"settings"');
    } finally {
      await counted.$disconnect();
    }
  });
});
