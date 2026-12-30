import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { toParisDay } from "@/lib/dates";
import { loadActor } from "@/server/auth/loadActor";
import { createDb, type Db } from "@/server/db";
import { completeAttestation } from "@/server/dossier/signing";
import type { Actor } from "@/server/policy/types";
import { parseAlertFilters } from "@/server/services/alerts";
import { runDigest } from "@/server/services/automation";
import { listDirectory, parseDirectoryQuery } from "@/server/services/directory";
import { undoFinalize } from "@/server/services/gaia";
import { personGlance } from "@/server/services/personGlance";
import { todayCorrections, todayLines } from "@/server/services/today";
import { validateTraining } from "@/server/services/trainingDates";
import { memoryStorage } from "@/server/storage/memory";
import {
  arrivalNivol,
  factsOf,
  finalizeArrival,
  inbox,
  paperAtGaia,
  signedAtGaia,
} from "@/test/db/arrivals";
import { makeUser } from "@/test/db/factories";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedBase } from "../../../../prisma/seed/index";

/** Where « Aujourd'hui » meets the erasure of the address and birth (ADR-084). Fictional data. */
const db = getTestDb();
const storage = memoryStorage();
const mail = inbox();
vi.mock("@/server/storage", async (original) => ({
  ...(await original<object>()),
  getStorage: () => storage,
}));
vi.mock("@/server/mail", async (original) => ({
  ...(await original<object>()),
  getMail: () => mail,
}));

const today = toParisDay();
const ADULT = "1990-05-04";
const HELD = {
  street: "12 allée des Essais",
  postalCode: "78000",
  city: "Villefictive",
  birthDate: new Date(`${ADULT}T00:00:00.000Z`),
  birthCity: "Naissanceville",
};
const RULE = "Données à effacer après le NIVOL";
const WAITS =
  "Adresse, naissance et personnes à prévenir à effacer : l'attestation n'est pas rangée.";
let actor: Actor;

async function setting(key: string, value: Prisma.InputJsonValue) {
  await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
const erasure = (value: "ON" | "OFF") => setting("SENSITIVE_ERASURE", value);
const page = (personId: string) =>
  db.personSensitive.upsert({ where: { personId }, create: { personId, ...HELD }, update: HELD });
const track = (personId: string) => db.traineeTrack.findFirstOrThrow({ where: { personId } });

async function toCorrect(query: Record<string, string> = {}, on: Db = db) {
  const { lines, counts, context } = await todayLines(on, actor, today);
  const filters = parseAlertFilters(query);
  return {
    lines,
    counts,
    corrections: await todayCorrections(on, actor, lines, filters, today, context),
  };
}
const erasureGroup = async (query: Record<string, string> = {}) =>
  (await toCorrect(query)).corrections.groups.find((g) => g.code === "ERASURE_PENDING");

/** NIVOL added, attestation not filed: the erasure waits for it. */
async function waiting() {
  const arrival = await signedAtGaia(db, storage, actor, { birthDate: ADULT });
  await page(arrival.personId);
  await finalizeArrival(
    db,
    actor,
    arrival.candidacyId,
    arrivalNivol(),
    "ADDRESS_BIRTH_AND_CONTACTS",
  );
  return db.person.findUniqueOrThrow({ where: { id: arrival.personId } });
}
/** On paper: erased in the transaction that adds the NIVOL. */
async function erasedOnPaper() {
  const arrival = await paperAtGaia(db, actor);
  await page(arrival.personId);
  await finalizeArrival(db, actor, arrival.candidacyId, arrivalNivol(), "ADDRESS_AND_BIRTH");
  expect(
    await db.personSensitive.findUniqueOrThrow({ where: { personId: arrival.personId } }),
  ).toMatchObject({ street: null, birthDate: null, birthErasedAt: expect.any(Date) as Date });
  return arrival;
}

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  await erasure("ON");
  mail.sent.length = 0;
  // Nobody holds a function: everything is « Pour moi ».
  const loaded = await loadActor(db, (await makeUser(db)).id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
});

describe("ERASURE_PENDING in « À corriger »", () => {
  it("has its group, its message and a button to « Arrivée »; filing the attestation settles it", async () => {
    const person = await waiting();
    const group = await erasureGroup();
    const href = `/benevoles/${person.ref}?onglet=dossier&voir=arrivee#arrivee`;
    expect(group).toMatchObject({ label: RULE, priority: "HIGH" });
    expect(group?.rows).toEqual([
      expect.objectContaining({
        personId: person.id,
        message: WAITS,
        action: { type: "link", label: "Voir l'arrivée", href },
      }),
    ]);
    // Its rule and its person, as an old link asks for them.
    expect(await erasureGroup({ regle: "ERASURE_PENDING" })).toEqual(group);
    expect(await erasureGroup({ personne: person.ref })).toEqual(group);

    await completeAttestation(db, storage, actor, person.id);
    expect(await erasureGroup({ pour: "tous" })).toBeUndefined();
  });

  it("OFF: neither the group nor the name of the rule, even with a mark left behind", async () => {
    const person = await waiting();
    expect((await toCorrect()).corrections.rules).toContain("ERASURE_PENDING");
    await erasure("OFF");
    expect(await erasureGroup()).toBeUndefined();
    expect(await erasureGroup({ pour: "tous" })).toBeUndefined();
    expect(await erasureGroup({ regle: "ERASURE_PENDING" })).toBeUndefined();
    expect((await toCorrect({ personne: person.ref })).corrections.rules).not.toContain(
      "ERASURE_PENDING",
    );
  });

  it("OFF: a mark changes no line, no number and no query", async () => {
    const person = await waiting();
    await erasure("OFF");
    async function read() {
      const queries: string[] = [];
      const on = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
      try {
        await on.$queryRaw`SELECT 1`;
        queries.length = 0;
        return { ...(await toCorrect({ pour: "tous" }, on)), queries: queries.toSorted() };
      } finally {
        await on.$disconnect();
      }
    }
    const marked = await read();
    await db.personSensitive.update({
      where: { personId: person.id },
      data: { erasureDueAt: null },
    });
    expect(await read()).toEqual(marked);
  });
});

it("the digest says it like any other alert, without a value; nothing of it while OFF", async () => {
  await setting("DIGEST_FREQUENCY", "MONTHLY");
  const first = (month: number) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + month, 1));
  await waiting();
  mail.sent.length = 0;
  await runDigest(db, first(1));
  expect(mail.sent).toHaveLength(1);
  const text = JSON.stringify(mail.sent);
  expect(text).toContain(WAITS);
  expect(text).not.toMatch(/allée|Villefictive|Naissanceville|1990/);

  await erasure("OFF");
  await runDigest(db, first(2));
  expect(JSON.stringify(mail.sent[1])).not.toContain(RULE);
});

describe("after the erasure", () => {
  it("the track opened by the NIVOL goes on: a PSE ends it", async () => {
    const { personId } = await erasedOnPaper();
    expect(await track(personId)).toMatchObject({ endedOn: null });
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const date = new Date(today.getTime() - 86_400_000);
    const record = await db.trainingRecord.create({
      data: { personId, referenceId: pse.id, result: "REGISTERED", date },
    });
    await validateTraining(db, actor, {
      recordId: record.id,
      seenDate: date,
      outcome: "PASSED",
      date,
    });
    expect(await track(personId)).toMatchObject({ endReason: "PSE_OBTAINED" });
  });

  it("the undo ends the track", async () => {
    const { personId, candidacyId } = await erasedOnPaper();
    await undoFinalize(db, actor, await factsOf(db, personId), {
      candidacyId,
      reason: "Erreur de NIVOL (fictif)",
    });
    expect(await track(personId)).toMatchObject({ endReason: "INTEGRATION_UNDONE" });
  });

  it("no screen asks for the birth again, nor calls the record incomplete, ON or OFF", async () => {
    const { personId } = await erasedOnPaper();
    for (const value of ["ON", "OFF"] as const) {
      await erasure(value);
      const { lines, corrections } = await toCorrect({ pour: "tous" });
      const said = JSON.stringify([lines, corrections.groups]);
      expect(said).toContain(personId);
      expect(said).not.toMatch(/incomplète|naissance/i);

      const list = await listDirectory(db, actor, parseDirectoryQuery({}), { day: today });
      const row = list.rows.find((r) => r.id === personId);
      expect(row?.toSettle.map((i) => i.kind)).not.toContain("NO_BIRTH_DATE");
      const wrong = await listDirectory(db, actor, parseDirectoryQuery({ raccourci: "corriger" }), {
        day: today,
      });
      expect(wrong.rows).toEqual([]);
      const glance = await personGlance(db, actor, personId, await factsOf(db, personId), today);
      expect(JSON.stringify(glance)).not.toMatch(/incomplète|naissance/i);
    }
  });
});
