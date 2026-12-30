import { beforeEach, describe, expect, it } from "vitest";
import {
  addContact,
  addDossier,
  breakPage,
  dossierAnswers,
  ERASED,
  filedDossier,
  held,
  sensitiveRows,
  setErasure,
  volunteer,
} from "@/test/db/erasures";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { withAudit } from "../audit";
import { attestationFiled } from "../dossier/signing";
import {
  eraseIfReady,
  erasureAnnouncement,
  erasureForecast,
  erasureOverdue,
  sensitiveFootprint,
} from "../sensitive";
import { retryErasures } from "../services/erasureRetry";
import { memoryStorage } from "../storage/memory";

/**
 * The people to notify go by the same single path as the address and the birth
 * (ADR-093). Fictional data only. `now` is 2 January 2027 in Paris.
 */
const db = getTestDb();
const now = new Date("2027-01-02T10:00:00.000Z");
const MARK = new Date("2027-01-01T08:00:00.000Z");
const MINOR = "2010-05-04";
const AT_18 = new Date("2028-05-04T08:00:00.000Z");
const NO_ADDRESS = {
  street: null,
  addressComplement: null,
  postalCode: null,
  city: null,
  country: null,
};
const NO_BIRTH = { birthDate: null, birthCity: null, birthDepartment: null, birthCountry: null };
const erase = (personId: string, at = now) =>
  withAudit(db, { userId: null, label: "Test" }, (tx, audit) =>
    eraseIfReady(tx, audit, personId, null, at),
  );
const page = (personId: string) => db.personSensitive.findUniqueOrThrow({ where: { personId } });
const change = (personId: string, data: Parameters<typeof db.personSensitive.update>[0]["data"]) =>
  db.personSensitive.update({ where: { personId }, data });
const forecast = (personId: string) => erasureForecast(db, personId, null, now);
/** Erased by the version before this one: her address and birth went, her contacts stayed. */
async function erasedBefore(options: Parameters<typeof volunteer>[1] = {}) {
  const id = await volunteer(db, options);
  await change(id, {
    ...NO_ADDRESS,
    ...NO_BIRTH,
    parentalAuthorization: false,
    addressErasedAt: MARK,
    birthErasedAt: MARK,
  });
  return id;
}

beforeEach(async () => {
  await resetDatabase(db);
  await setErasure(db, "ON");
});

describe("an adult", () => {
  it("loses every contact, on her page and in every dossier; a day is kept, never a value", async () => {
    const id = await volunteer(db, { mark: MARK });
    await addContact(db, id);
    await addDossier(db, id, "VOID");
    const other = await volunteer(db, { mark: MARK });

    expect(await erase(id)).toEqual({
      status: "DONE",
      address: true,
      birth: true,
      contacts: true,
      keepUntil: null,
    });

    expect(await held(db, id)).toEqual(ERASED);
    expect((await page(id)).contactsErasedAt).toEqual(now);
    const [dossier] = await db.dossierSubmission.findMany({ where: { personId: id } });
    expect(dossier?.data).toEqual({
      identity: { lastName: "Fictif-Essai" },
      contact: { phone: "+33639981234" },
    });
    expect(await held(db, other)).toMatchObject({ contacts: true });
    const said = await db.auditLog.findMany({ where: { entity: "SensitiveErasure" } });
    expect(said.map((e) => e.newValue)).toEqual([["adresse", "naissance", "personnes à prévenir"]]);
  });

  it.each([0, 4, 5])(
    "a dossier of version %i: questions no longer asked go too; the note of the page stays",
    async (schemaVersion) => {
      const id = await volunteer(db, { mark: MARK, person: { notes: "Note fictive" } });
      const { emergency, ...rest } = dossierAnswers();
      const old = {
        civility: "MME",
        postalCode: "78999",
        city: "Villefictive",
        country: "Francefictive",
        phone2: "+33639985679",
        email: "proche@exemple.test",
      };
      const dossier = await addDossier(db, id, "VOID", {
        ...rest,
        emergency: { ...emergency, ...old },
      });
      await db.dossierSubmission.update({ where: { id: dossier.id }, data: { schemaVersion } });
      expect(await erase(id)).toMatchObject({ status: "DONE", contacts: true });
      const after = await db.dossierSubmission.findUniqueOrThrow({ where: { id: dossier.id } });
      expect(after.data).toEqual({
        identity: { lastName: "Fictif-Essai" },
        contact: { phone: "+33639981234" },
      });
      const { notes } = await db.person.findUniqueOrThrow({ where: { id } });
      expect(notes).toBe("Note fictive");
    },
  );

  it("only contacts are left: they go, and only they are said erased", async () => {
    const id = await volunteer(db, { mark: MARK });
    await change(id, { ...NO_ADDRESS, ...NO_BIRTH, parentalAuthorization: false });
    expect(await erasureAnnouncement(db, id, now)).toBe("CONTACTS");
    expect(await erase(id)).toMatchObject({ address: false, birth: false, contacts: true });
    expect(await page(id)).toMatchObject({
      addressErasedAt: null,
      birthErasedAt: null,
      contactsErasedAt: now,
      erasureDueAt: null,
    });
  });

  it("no contact anywhere: nothing is said erased", async () => {
    const id = await volunteer(db, { mark: MARK, contact: false });
    expect(await erase(id)).toMatchObject({ contacts: false });
    expect((await page(id)).contactsErasedAt).toBeNull();
  });

  it("the traces of erased contacts are still found when she is purged", async () => {
    const id = await volunteer(db, { mark: MARK });
    const { id: contactId } = await db.emergencyContact.findFirstOrThrow({
      where: { personId: id },
    });
    await erase(id);
    expect((await sensitiveFootprint(db, id)).rowIds).toContain(contactId);
  });

  it("a crash in the middle undoes everything", async () => {
    const id = await volunteer(db, { mark: MARK });
    await addDossier(db, id, "VOID");
    const before = await sensitiveRows(db);
    const repair = await breakPage(db, id);
    await expect(erase(id)).rejects.toThrow();
    await repair();
    expect(await sensitiveRows(db)).toEqual(before);
    expect(await erase(id)).toMatchObject({ contacts: true });
  });
});

describe("in doubt, nothing goes", () => {
  it.each([
    ["the setting is OFF", () => setErasure(db, "OFF")],
    [
      "her NIVOL is gone",
      (id: string) =>
        db.person.update({ where: { id }, data: { nivol: null, status: "CANDIDATE" } }),
    ],
    [
      "an application is open",
      (id: string) => db.candidacy.create({ data: { personId: id, stage: "CONFIRMED" } }),
    ],
    ["a dossier waits for a signature", (id: string) => addDossier(db, id, "SUBMITTED")],
    ["the attestation is not filed", (id: string) => addDossier(db, id, "COMPLETE")],
    [
      "her birth is unknown and a parent authorised",
      (id: string) => change(id, { birthDate: null }),
    ],
    [
      "the contacts of a dossier cannot be read",
      (id: string) =>
        addDossier(db, id, "VOID", { ...dossierAnswers(), emergency: "Prochefictif" }),
    ],
  ])("%s", async (_, make) => {
    const id = await volunteer(db, { mark: MARK });
    await make(id);
    const before = await sensitiveRows(db);
    expect(await erase(id)).toMatchObject({ status: "WAITING" });
    expect(await sensitiveRows(db)).toEqual(before);
  });
});

describe("a minor", () => {
  it("keeps her contacts with her birth, everywhere, until 18; then the daily task erases them", async () => {
    const storage = memoryStorage();
    const id = await volunteer(db, { birth: MINOR });
    await filedDossier(db, storage, id, dossierAnswers(MINOR));
    await change(id, { erasureDueAt: MARK });
    expect(await erasureAnnouncement(db, id, now)).toBe("ADDRESS");
    const daily = (at: Date) => retryErasures(db, () => storage, at);

    expect(await daily(now)).toEqual({ erased: 1, waiting: 0, failed: 0 });
    expect(await held(db, id)).toEqual({
      address: false,
      birth: true,
      contacts: true,
      marked: true,
    });
    expect(await erasureOverdue(db, id, now, storage)).toBeNull();
    const dossier = async () =>
      (await db.dossierSubmission.findFirstOrThrow({ where: { personId: id } })).data;
    expect(await dossier()).toHaveProperty("emergency.lastName");

    expect(await daily(new Date("2028-05-03T21:59:00.000Z"))).toMatchObject({ erased: 0 });
    expect(await daily(AT_18)).toMatchObject({ erased: 1 });
    expect(await held(db, id)).toEqual(ERASED);
    expect(await dossier()).not.toHaveProperty("emergency");
  });
});

describe("an abandoned return covers only what it brought", () => {
  it("the contacts of its dossier go, those of her page and older dossiers stay", async () => {
    const id = await volunteer(db, { mark: MARK });
    const older = await addDossier(db, id, "VOID");
    await db.dossierSubmission.update({
      where: { id: older.id },
      data: { createdAt: new Date("2020-01-01T10:00:00.000Z") },
    });
    await db.candidacy.create({
      data: {
        personId: id,
        stage: "ABANDONED",
        abandonReason: "OTHER",
        createdAt: new Date("2026-11-01T10:00:00.000Z"),
        closedAt: MARK,
      },
    });
    const brought = await addDossier(db, id, "VOID", {
      emergency: dossierAnswers().emergency,
    });
    await db.dossierSubmission.update({
      where: { id: brought.id },
      data: { createdAt: new Date("2026-11-10T10:00:00.000Z") },
    });

    expect(await erase(id)).toMatchObject({ address: false, birth: false, contacts: true });
    expect(await held(db, id)).toMatchObject({ address: true, birth: true, contacts: true });
    expect((await page(id)).contactsErasedAt).toBeNull();
    const data = async (dossierId: string) =>
      (await db.dossierSubmission.findUniqueOrThrow({ where: { id: dossierId } })).data;
    expect(await data(brought.id)).toEqual({});
    expect(await data(older.id)).toHaveProperty("emergency.lastName");
  });
});

describe("somebody erased before her contacts were", () => {
  it("the command counts her: only contacts are left", async () => {
    const id = await erasedBefore();
    expect(await forecast(id)).toEqual({
      status: "READY",
      address: false,
      birth: false,
      contacts: true,
      places: {
        page: { address: false, birth: false, contacts: true },
        dossiers: expect.objectContaining({ address: false, birth: false }) as unknown,
      },
      onPaper: true,
    });
  });

  it("her attestation keeps proving her, though its dossier has no birth any more", async () => {
    const storage = memoryStorage();
    const id = await erasedBefore();
    await filedDossier(db, storage, id, { emergency: dossierAnswers().emergency });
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
    const filed = await attestationFiled(db, storage, id);
    expect(await erasureForecast(db, id, filed, now)).toMatchObject({
      status: "READY",
      contacts: true,
      onPaper: false,
    });
  });

  it("no birth had ever been known, nor any parent: her address was erased as an adult's", async () => {
    const id = await erasedBefore();
    await change(id, { birthErasedAt: null });
    expect(await forecast(id)).toMatchObject({ status: "READY", contacts: true });
    await change(id, { parentalAuthorization: true });
    expect(await forecast(id)).toEqual({ status: "BIRTH_UNKNOWN" });
  });

  it("nothing was ever erased and no birth is known: left alone", async () => {
    const id = await volunteer(db, { birth: null });
    await change(id, { ...NO_ADDRESS, ...NO_BIRTH, parentalAuthorization: false });
    expect(await forecast(id)).toEqual({ status: "BIRTH_UNKNOWN" });
  });

  it("nothing left at all: nothing to do", async () => {
    expect(await forecast(await erasedBefore({ contact: false }))).toEqual({ status: "EMPTY" });
  });
});

describe("something late is said with what it is", () => {
  it("an adult: contacts too; a minor: the address alone", async () => {
    const adult = await volunteer(db, { mark: MARK });
    const minor = await volunteer(db, { mark: MARK, birth: MINOR });
    expect(await erasureOverdue(db, adult, now)).toMatchObject({ contacts: true });
    expect(await erasureOverdue(db, minor, now)).toMatchObject({ address: true, contacts: false });
  });

  it("only contacts are left: still owed", async () => {
    const id = await erasedBefore();
    await change(id, { erasureDueAt: MARK });
    expect(await erasureOverdue(db, id, now)).toMatchObject({
      address: false,
      birth: false,
      contacts: true,
    });
  });
});
