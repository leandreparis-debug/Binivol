import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { reenterSchema } from "@/lib/candidacyForms";
import { toParisDay } from "@/lib/dates";
import { loadActor } from "@/server/auth/loadActor";
import { completeAttestation } from "@/server/dossier/signing";
import type { Actor } from "@/server/policy/types";
import { arrivalErasure, sensitiveErasure } from "@/server/services/erasureView";
import { enterAddressAndBirthAgain, undoFinalize } from "@/server/services/gaia";
import { memoryStorage } from "@/server/storage/memory";
import {
  abandon,
  arrivalNivol,
  factsOf,
  finalizeArrival,
  paperAtGaia,
  signedAtGaia,
} from "@/test/db/arrivals";
import { getTestDb } from "@/test/db/testDatabase";

/** What the screens are told about the erasure (ADR-084): dates and reasons, never a value. */
const db = getTestDb();
const storage = memoryStorage();
let actor: Actor;

const today = toParisDay();
const ADULT = "1990-05-04";
const MINOR = `${String(today.getUTCFullYear() - 16)}-01-01`;
const NOTHING = {
  announced: "NONE",
  keepsBirth: false,
  erased: { address: null, birth: null, contacts: null },
  birthRequired: false,
};

const setting = (value: "ON" | "OFF") =>
  db.setting.update({ where: { key: "SENSITIVE_ERASURE" }, data: { value } });

async function onPaper(birthDate: string) {
  const arrival = await paperAtGaia(db, actor);
  const data = { street: "12 allée des Essais", birthDate: new Date(birthDate) };
  await db.personSensitive.upsert({
    where: { personId: arrival.personId },
    create: { personId: arrival.personId, ...data },
    update: data,
  });
  return arrival;
}
const arrivalOf = async (personId: string) =>
  arrivalErasure(db, actor, personId, await factsOf(db, personId));
const cardOf = async (personId: string) =>
  sensitiveErasure(db, actor, personId, await factsOf(db, personId), new Date(), storage);

beforeAll(async () => {
  await seedDemo(db);
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
});
beforeEach(() => setting("OFF"));

describe("OFF", () => {
  it.each([
    ["an adult", ADULT],
    ["a minor", MINOR],
  ])("nothing to say, before and after the NIVOL: %s", async (_who, birthDate) => {
    const g = await onPaper(birthDate);
    expect(await arrivalOf(g.personId)).toEqual(NOTHING);
    expect(await cardOf(g.personId)).toBeNull();
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    expect(await arrivalOf(g.personId)).toEqual(NOTHING);
    expect(await cardOf(g.personId)).toBeNull();
  });

  it("what was erased while ON is still said, and nothing is promised", async () => {
    await setting("ON");
    const g = await onPaper(MINOR);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
    await setting("OFF");
    expect(await cardOf(g.personId)).toEqual({
      before: null,
      erased: { address: expect.any(Date) as Date, birth: null, contacts: null },
      birthWaits: false,
      waiting: null,
    });
  });
});

describe("ON", () => {
  beforeEach(() => setting("ON"));

  it("an adult: announced, then erased with its date", async () => {
    const g = await onPaper(ADULT);
    const announced = { announced: "ADDRESS_AND_BIRTH", keepsBirth: false };
    expect(await arrivalOf(g.personId)).toMatchObject(announced);
    expect(await cardOf(g.personId)).toMatchObject({ before: announced, birthWaits: false });
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    const erased = {
      address: expect.any(Date) as Date,
      birth: expect.any(Date) as Date,
      contacts: null,
    };
    expect(await arrivalOf(g.personId)).toEqual({ ...NOTHING, erased });
    expect(await cardOf(g.personId)).toEqual({
      before: null,
      erased,
      birthWaits: false,
      waiting: null,
    });
  });

  it("a minor: her birth waits, no date of birth and no birthday leave the server", async () => {
    const g = await onPaper(MINOR);
    expect(await arrivalOf(g.personId)).toMatchObject({ announced: "ADDRESS", keepsBirth: true });
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS");
    const card = await cardOf(g.personId);
    expect(card).toMatchObject({
      erased: { address: expect.any(Date) as Date, birth: null },
      birthWaits: true,
      waiting: null,
    });
    expect(JSON.stringify(card)).not.toContain(MINOR.slice(5));
  });

  it("an attestation that waits: why", async () => {
    const g = await signedAtGaia(db, storage, actor, { birthDate: ADULT });
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
    expect(await cardOf(g.personId)).toMatchObject({
      erased: { address: null, birth: null },
      waiting: { reason: "ATTESTATION" },
    });
    await completeAttestation(db, storage, actor, g.personId);
    expect((await cardOf(g.personId))?.waiting).toBeNull();
  });

  it("undone: the dates are still said, for the undo and the Gaia sheet", async () => {
    const g = await onPaper(ADULT);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
    await undoFinalize(db, actor, await factsOf(db, g.personId), {
      candidacyId: g.candidacyId,
      reason: "Erreur (fictif)",
    });
    expect((await arrivalOf(g.personId)).erased.birth).toBeInstanceOf(Date);
  });

  it("undone: the birth is required for the attestation of a complete dossier, not on paper", async () => {
    const paper = await onPaper(ADULT);
    const signed = await signedAtGaia(db, storage, actor, { birthDate: ADULT });
    for (const { candidacyId, personId } of [paper, signed]) {
      expect((await arrivalOf(personId)).birthRequired).toBe(false);
      await finalizeArrival(
        db,
        actor,
        candidacyId,
        arrivalNivol(),
        personId === signed.personId ? "ADDRESS_BIRTH_AND_CONTACTS" : "ADDRESS_AND_BIRTH",
      );
    }
    await completeAttestation(db, storage, actor, signed.personId);
    for (const { candidacyId, personId } of [paper, signed])
      await undoFinalize(db, actor, await factsOf(db, personId), {
        candidacyId,
        reason: "Erreur (fictif)",
      });
    expect((await arrivalOf(paper.personId)).birthRequired).toBe(false);
    expect((await arrivalOf(signed.personId)).birthRequired).toBe(true);
    await enterAddressAndBirthAgain(
      db,
      actor,
      await factsOf(db, signed.personId),
      reenterSchema.parse({
        personId: signed.personId,
        birthDate: ADULT,
        birthCity: "Naissanceville",
        birthDepartment: "78",
        birthCountry: "France",
        street: "12 allée des Essais",
        postalCode: "78000",
        city: "Villefictive",
        country: "France",
      }),
    );
    expect(await arrivalOf(signed.personId)).toMatchObject({
      birthRequired: false,
      erased: { address: null, birth: null },
    });
  });

  it("erased, then written again by an older version: the date hides nobody (L2)", async () => {
    const g = await signedAtGaia(db, storage, actor, { birthDate: ADULT });
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol(), "ADDRESS_BIRTH_AND_CONTACTS");
    await completeAttestation(db, storage, actor, g.personId);
    expect((await cardOf(g.personId))?.erased.contacts).toBeInstanceOf(Date);
    await db.emergencyContact.create({
      data: { personId: g.personId, firstName: "Anne", lastName: "Prochefictif" },
    });
    expect((await cardOf(g.personId))?.erased).toMatchObject({
      address: expect.any(Date) as Date,
      contacts: null,
    });
  });

  it("somebody integrated while OFF: nothing is promised, she belongs to the command", async () => {
    await setting("OFF");
    const g = await onPaper(MINOR);
    await finalizeArrival(db, actor, g.candidacyId, arrivalNivol());
    await setting("ON");
    expect(await cardOf(g.personId)).toBeNull();
  });

  it("an application given up without a NIVOL: nothing is announced", async () => {
    const g = await onPaper(ADULT);
    await abandon(db, actor, g.candidacyId, "GAIA");
    expect(await cardOf(g.personId)).toBeNull();
  });
});
