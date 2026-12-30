import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import { sha256Hex } from "@/server/documentFile";
import type { Actor } from "@/server/policy/types";
import { memoryStorage } from "@/server/storage/memory";
import { DAILY_JOB, runGreetings } from "@/server/services/automation";
import { saveAutomationSettings } from "@/server/services/automationAdmin";
import { listDirectory, parseDirectoryQuery } from "@/server/services/directory";
import { directoryExport, matrixExport, prefectureExport } from "@/server/services/exports";
import { gdprExport } from "@/server/services/gdprExport";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { pdfText } from "@/test/pdfText";
import { seedBase } from "../../../../prisma/seed/index";

/** What the screens, alerts, e-mails and exports say of an erasure (ADR-084). Fictional data only. */
const db = getTestDb();
const day = new Date("2027-01-02T00:00:00.000Z");
const LONG_AGO = new Date("2026-01-01T10:00:00.000Z");
const YESTERDAY = new Date("2027-01-01T10:00:00.000Z");
const TODAY = new Date("2027-01-02T08:00:00.000Z");
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const ADULT = at("1990-05-04");
const MINOR = at("2010-05-04");
const ADDRESS = {
  street: "12 allée des Essais",
  addressComplement: "Bâtiment Fictif",
  postalCode: "78999",
  city: "Villefictive",
  country: "Francefictive",
};
const PLACE = {
  birthCity: "Naissanceville",
  birthDepartment: "Départementfictif",
  birthCountry: "Paysfictif",
};
let actor: Actor;
/** The configured storage of these tests: the alerts read the attestation back from it. */
const storage = memoryStorage();
vi.mock("@/server/storage", async (original) => ({
  ...(await original<object>()),
  getStorage: () => storage,
}));

async function setting(key: string, value: Prisma.InputJsonValue) {
  const row = { value, updatedAt: LONG_AGO };
  await db.setting.upsert({ where: { key }, create: { key, ...row }, update: row });
}

/** A daily task that went to its end that day. */
const ran = (on: Date, status: "DONE" | "FAILED" | "RUNNING" = "DONE") =>
  db.jobRun.create({ data: { job: DAILY_JOB, day: on, startedAt: on, status } });

async function volunteer(
  sensitive: Partial<Prisma.PersonSensitiveUncheckedCreateInput> = {},
  person: Partial<Prisma.PersonUncheckedCreateInput> = {},
) {
  const row = await makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    email: "lina@exemple.test",
    ...person,
  });
  await db.personSensitive.create({ data: { personId: row.id, ...sensitive } });
  return row;
}

/** A complete dossier with these answers, without a filed attestation. */
const complete = (personId: string, data: Prisma.InputJsonValue) =>
  db.dossierSubmission.create({
    data: {
      personId,
      status: "COMPLETE",
      completedAt: YESTERDAY,
      submittedAt: YESTERDAY,
      updatedAt: YESTERDAY,
      data,
    },
  });

/** The attestation of a complete dossier, recorded for the NIVOL, with its file. */
async function file(submissionId: string, personId: string, nivol: string | null) {
  const bytes = Buffer.from(`attestation fictive ${submissionId}`);
  const sha256 = sha256Hex(bytes);
  await storage.put(`documents/${submissionId}.pdf`, bytes, "application/pdf");
  await db.document.create({
    data: {
      personId,
      submissionId,
      createdAt: YESTERDAY,
      kind: "APTITUDE",
      copy: "UL",
      storageKey: `documents/${submissionId}.pdf`,
      fileName: "attestation.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12,
      sha256,
    },
  });
  await db.signature.create({
    data: {
      submissionId,
      signerRole: "VOLUNTEER",
      signerName: "Lina Fictif",
      typedName: "Lina Fictif",
      method: "DOSSIER_LINK",
      signedAt: YESTERDAY,
      documentHashes: { [`attestation.pdf (NIVOL ${nivol ?? ""})`]: sha256 },
    },
  });
}

const messages = async (personId: string, code = "ERASURE_PENDING") =>
  (await alertsFor(db, actor, { day, scope: "all", personIds: [personId] }))
    .filter((a) => a.code === code)
    .map((a) => a.message);

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  await setting("SENSITIVE_ERASURE", "ON");
  const user = await makeUser(db);
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
});

describe("alert ERASURE_PENDING", () => {
  const NOT_FILED = "Adresse et naissance à effacer : l'attestation n'est pas rangée.";
  const LATE = "Adresse et naissance à effacer : l'effacement n'a pas encore eu lieu.";

  it("the attestation is not filed: said the same day, and never while the setting is OFF", async () => {
    const p = await volunteer({ ...ADDRESS, birthDate: ADULT, erasureDueAt: TODAY });
    await complete(p.id, { identity: { birthDate: "1990-05-04" } });
    expect(await messages(p.id)).toEqual([NOT_FILED]);
    for (const value of ["OFF", "on"]) {
      await setting("SENSITIVE_ERASURE", value);
      expect(await messages(p.id)).toEqual([]);
    }
  });

  it("without a mark, nothing is owed", async () => {
    const p = await volunteer({ ...ADDRESS, birthDate: ADULT });
    await complete(p.id, {});
    expect(await messages(p.id)).toEqual([]);
  });

  it("only a dossier still holds the values: owed all the same", async () => {
    const p = await volunteer({ erasureDueAt: TODAY });
    await complete(p.id, { contact: { city: "Villefictive" } });
    expect(await messages(p.id)).toEqual(["Adresse à effacer : l'attestation n'est pas rangée."]);
  });

  it("filed and still there: said once a daily task of a later day has run", async () => {
    const p = await volunteer({ ...ADDRESS, birthDate: ADULT, erasureDueAt: YESTERDAY });
    const dossier = await complete(p.id, { identity: { birthDate: "1990-05-04" } });
    await file(dossier.id, p.id, p.nivol);
    // The task of the day of the mark may have run before it.
    await ran(at("2027-01-01"));
    expect(await messages(p.id)).toEqual([]);
    const today = await ran(day, "RUNNING");
    for (const status of ["RUNNING", "FAILED"] as const) {
      await db.jobRun.update({ where: { id: today.id }, data: { status } });
      expect(await messages(p.id)).toEqual([]);
    }
    await db.jobRun.update({ where: { id: today.id }, data: { status: "DONE" } });
    expect(await messages(p.id)).toEqual([LATE]);
  });

  it("no daily task has ever run: never late, however old the mark", async () => {
    const p = await volunteer({ ...ADDRESS, birthDate: ADULT, erasureDueAt: LONG_AGO });
    expect(await messages(p.id)).toEqual([]);
    await ran(day);
    expect(await messages(p.id)).toEqual([LATE]);
  });

  it("not late when it only became possible after the last daily task", async () => {
    await ran(day);
    const late = () => volunteer({ ...ADDRESS, erasureDueAt: YESTERDAY });
    const closed = await late();
    await db.candidacy.create({
      data: { personId: closed.id, stage: "DONE", closedAt: TODAY },
    });
    const voided = await late();
    await db.dossierSubmission.create({
      data: { personId: voided.id, status: "VOID", data: {}, updatedAt: TODAY },
    });
    const filed = await late();
    const dossier = await complete(filed.id, {});
    await file(dossier.id, filed.id, filed.nivol);
    await db.document.updateMany({
      where: { personId: filed.id },
      data: { createdAt: TODAY },
    });
    const link = await late();
    await db.dossierLink.create({
      data: {
        personId: link.id,
        tokenHash: "a".repeat(64),
        expiresAt: new Date("2027-02-01T00:00:00.000Z"),
        revokedAt: TODAY,
      },
    });
    for (const p of [closed, voided, filed, link]) expect(await messages(p.id)).toEqual([]);

    const p = await late();
    expect(await messages(p.id)).toHaveLength(1);
    await db.setting.update({
      where: { key: "SENSITIVE_ERASURE" },
      data: { updatedAt: TODAY },
    });
    expect(await messages(p.id)).toEqual([]);
  });

  it("a minor waiting for 18 is not overdue; her address is", async () => {
    const p = await volunteer({ birthDate: MINOR, ...PLACE, erasureDueAt: YESTERDAY });
    await complete(p.id, { identity: { birthDate: "2010-05-04" } });
    expect(await messages(p.id)).toEqual([]);
    await db.personSensitive.update({ where: { personId: p.id }, data: ADDRESS });
    expect(await messages(p.id)).toEqual(["Adresse à effacer : l'attestation n'est pas rangée."]);
  });

  it("18 years old: the birth is due that day, late once the task of that day has run", async () => {
    await ran(at("2027-01-01"));
    const today = await volunteer({ birthDate: at("2009-01-02"), erasureDueAt: at("2026-01-01") });
    const yesterday = await volunteer({
      birthDate: at("2009-01-01"),
      erasureDueAt: at("2026-01-01"),
    });
    expect(await messages(today.id)).toEqual([]);
    expect(await messages(yesterday.id)).toEqual([
      "Naissance à effacer : l'effacement n'a pas encore eu lieu.",
    ]);
    await ran(day);
    expect(await messages(today.id)).toHaveLength(1);
  });

  it("one copy says minor: her birth is not due", async () => {
    await ran(day);
    const p = await volunteer({ birthDate: ADULT, erasureDueAt: YESTERDAY });
    await db.dossierSubmission.create({
      data: { personId: p.id, status: "VOID", data: { identity: { birthDate: "2010-05-04" } } },
    });
    expect(await messages(p.id)).toEqual([]);
  });

  it("an unreadable birth, on the page or in a dossier, is said: it never solves itself", async () => {
    const unreadable = [
      "Adresse, naissance et personnes à prévenir à effacer : une donnée est illisible. Vérifie sa naissance et ses dossiers.",
    ];
    const onPage = await volunteer({ birthDate: at("0201-05-04"), erasureDueAt: TODAY });
    expect(await messages(onPage.id)).toEqual(unreadable);
    const inDossier = await volunteer({ erasureDueAt: TODAY });
    await db.dossierSubmission.create({
      data: {
        personId: inDossier.id,
        status: "VOID",
        data: { identity: { birthDate: "mai 2010" } },
      },
    });
    expect(await messages(inDossier.id)).toEqual(unreadable);
  });

  it("the file of the attestation is lost: said, and late again once it is back", async () => {
    const p = await volunteer({ ...ADDRESS, erasureDueAt: YESTERDAY });
    const dossier = await complete(p.id, {});
    await file(dossier.id, p.id, p.nivol);
    await ran(day);
    const key = `documents/${dossier.id}.pdf`;
    const bytes = storage.files.get(key);
    storage.files.delete(key);
    expect(await messages(p.id)).toEqual([
      "Adresse à effacer : le fichier de l'attestation n'a pas pu être relu.",
    ]);
    await storage.put(key, bytes ?? Buffer.alloc(0), "application/pdf");
    expect(await messages(p.id)).toEqual([
      "Adresse à effacer : l'effacement n'a pas encore eu lieu.",
    ]);
  });

  it("her birth is known and the signed dossier has none: said, without the value", async () => {
    const p = await volunteer({ ...ADDRESS, birthDate: ADULT, erasureDueAt: TODAY });
    await complete(p.id, {});
    const said = await messages(p.id);
    expect(said).toEqual([
      "Adresse et naissance à effacer : le dossier signé n'a pas de date de naissance lisible, l'attestation ne peut pas être faite.",
    ]);
    expect(JSON.stringify(said)).not.toMatch(/1990|allée/);
  });

  it("not overdue while she applies again; a dossier in progress without an application is said", async () => {
    const applying = await volunteer({ ...ADDRESS, erasureDueAt: YESTERDAY });
    await db.candidacy.create({ data: { personId: applying.id, stage: "FIRST_CONTACT" } });
    const signing = await volunteer({ ...ADDRESS, erasureDueAt: YESTERDAY });
    await db.dossierSubmission.create({
      data: { personId: signing.id, status: "SIGNED", data: {} },
    });
    expect(await messages(applying.id)).toEqual([]);
    expect(await messages(signing.id)).toEqual([
      "Adresse à effacer : un dossier est en cours. Termine-le, ou classe-le s'il est envoyé sans aucune signature.",
    ]);
    await db.candidacy.updateMany({ data: { stage: "DONE", closedAt: YESTERDAY } });
    await ran(day);
    expect(await messages(applying.id)).toEqual([
      "Adresse à effacer : l'effacement n'a pas encore eu lieu.",
    ]);
  });
});

describe("the rule switched off, while the setting hides it", () => {
  const save = (disabled: string[]) =>
    saveAutomationSettings(db, actor, {
      section: "alerts",
      disabled,
      coreCodes: ["PSE"],
      companions: {},
    });
  const disabled = async () =>
    (await db.setting.findUniqueOrThrow({ where: { key: "ALERT_RULES_DISABLED" } })).value;

  it("OFF: saving the others keeps it off; ON: the form decides", async () => {
    actor = { ...actor, profiles: new Set(["TOPAZE"]) };
    await save(["ERASURE_PENDING", "B3_DUE"]);
    await setting("SENSITIVE_ERASURE", "OFF");
    await save(["TRAINING_EXPIRING"]);
    expect(await disabled()).toEqual(["TRAINING_EXPIRING", "ERASURE_PENDING"]);
    await setting("SENSITIVE_ERASURE", "ON");
    await save(["TRAINING_EXPIRING"]);
    expect(await disabled()).toEqual(["TRAINING_EXPIRING"]);
    await setting("SENSITIVE_ERASURE", "OFF");
    await save(["B3_DUE"]);
    expect(await disabled()).toEqual(["B3_DUE"]);
  });
});

describe("an erased birth on the other screens", () => {
  it("is not asked again with a NIVOL, setting ON or already erased; OFF, as before", async () => {
    const never = await volunteer();
    const erased = await volunteer({ birthErasedAt: YESTERDAY });
    const asked = (id: string) => messages(id, "PROFILE_INCOMPLETE");
    expect([await asked(never.id), await asked(erased.id)]).toEqual([[], []]);
    await setting("SENSITIVE_ERASURE", "OFF");
    expect([await asked(never.id), await asked(erased.id)]).toEqual([
      ["Manque : date de naissance."],
      [],
    ]);
  });

  it("directory: an erased adult is neither a minor nor to correct; a minor stays a minor", async () => {
    const erased = await volunteer({ birthErasedAt: YESTERDAY, addressErasedAt: YESTERDAY });
    const minor = await volunteer({
      birthDate: MINOR,
      addressErasedAt: YESTERDAY,
      parentalAuthorization: true,
    });
    const refs = async (query: Record<string, string>) =>
      (await listDirectory(db, actor, parseDirectoryQuery(query), { day })).rows.map((r) => r.ref);
    expect((await refs({})).sort()).toEqual([erased.ref, minor.ref].sort());
    expect(await refs({ mineur: "1" })).toEqual([minor.ref]);
    expect(await refs({ raccourci: "corriger" })).toEqual([]);
  });
});

describe("greetings", () => {
  it("birthday e-mails skip an erased birth, the engagement anniversary goes on", async () => {
    await setting("GREETING_EMAILS_ENABLED", true);
    const born = { birthDate: at("1990-01-02") };
    const known = await volunteer(born);
    const erased = await volunteer({ birthErasedAt: YESTERDAY });
    const engaged = await volunteer({ birthErasedAt: YESTERDAY }, { entryDate: at("2024-01-02") });
    await runGreetings(db, day);
    const sent = await db.automatedMessage.findMany({ select: { personId: true, kind: true } });
    expect(sent).toHaveLength(2);
    expect(sent).toContainEqual({ personId: known.id, kind: "BIRTHDAY" });
    expect(sent).toContainEqual({ personId: engaged.id, kind: "ENGAGEMENT_ANNIVERSARY" });
    expect(sent.some((m) => m.personId === erased.id)).toBe(false);
  });
});

describe("exports", () => {
  function unzip(zip: Buffer): Map<string, Buffer> {
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    let offset = zip.readUInt32LE(end + 16);
    const out = new Map<string, Buffer>();
    for (let i = 0; i < zip.readUInt16LE(end + 10); i += 1) {
      const nameLength = zip.readUInt16LE(offset + 28);
      const local = zip.readUInt32LE(offset + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26);
      out.set(
        zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8"),
        inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(offset + 20))),
      );
      offset += 46 + nameLength;
    }
    return out;
  }
  async function exported(personId: string) {
    const files = unzip((await gdprExport(db, null, actor, personId)).zip);
    const json = JSON.parse(files.get("donnees.json")?.toString("utf8") ?? "{}") as {
      donnees_sensibles: Record<string, unknown>;
    };
    return {
      json: json.donnees_sensibles,
      pdf: await pdfText(files.get("resume.pdf") ?? Buffer.alloc(0)),
    };
  }
  const NEW_KEYS = [
    "adresse",
    "naissance",
    "addressErasedAt",
    "birthErasedAt",
    "contactsErasedAt",
    "erasureDueAt",
  ];

  it("erased, never given and present are three texts", async () => {
    // 23:30 UTC on 1 January: 2 January in Paris.
    const when = new Date("2027-01-01T23:30:00.000Z");
    const erased = await exported(
      (await volunteer({ addressErasedAt: when, birthErasedAt: when, contactsErasedAt: when })).id,
    );
    const never = await exported((await volunteer()).id);
    const present = await exported(
      (await volunteer({ ...ADDRESS, ...PLACE, birthDate: ADULT, erasureDueAt: when })).id,
    );

    expect(erased.json).toMatchObject({
      birthDate: null,
      street: null,
      adresse: "Effacée le 2 janvier 2027",
      naissance: "Effacée le 2 janvier 2027",
    });
    expect(erased.pdf).toContain("Naissance : effacée le 2 janvier 2027");
    expect(erased.pdf).toContain("Adresse : effacée le 2 janvier 2027");
    expect(erased.pdf).toContain("Personnes à prévenir : effacées le 2 janvier 2027");
    expect(never.pdf).toContain("Naissance : non renseignée");
    expect(never.pdf).toContain("Adresse : non renseignée");
    expect(present.json).toMatchObject({ ...ADDRESS, ...PLACE });
    expect(present.pdf).toContain("Naissance : 04/05/1990 à Naissanceville");
    expect(present.pdf).toContain("Adresse : 12 allée des Essais 78999 Villefictive");
    // Nothing erased: the same keys as before.
    for (const { json } of [never, present])
      for (const key of NEW_KEYS) expect(json).not.toHaveProperty(key);
  });

  it("a minor: her address is erased, her birth is there", async () => {
    const { json, pdf } = await exported(
      (await volunteer({ birthDate: MINOR, addressErasedAt: TODAY, erasureDueAt: TODAY })).id,
    );
    expect(json).toMatchObject({ adresse: "Effacée le 2 janvier 2027" });
    expect(json).not.toHaveProperty("naissance");
    expect(json).not.toHaveProperty("erasureDueAt");
    expect(pdf).toContain("Naissance : 04/05/2010");
  });

  it("no CSV holds an address or a birth", async () => {
    const p = await volunteer({ ...ADDRESS, ...PLACE, birthDate: ADULT });
    await complete(p.id, { identity: { birthDate: "1990-05-04", ...PLACE }, contact: ADDRESS });
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    await db.trainingRecord.create({
      data: {
        personId: p.id,
        referenceId: pse.id,
        result: "PASSED",
        date: at("2026-06-01"),
        expiresAt: at("2027-12-31"),
      },
    });
    const files = [
      await prefectureExport(db, actor, day),
      await directoryExport(db, actor, parseDirectoryQuery({}), day),
      await matrixExport(db, actor, null, day),
    ];
    for (const { csv } of files) {
      expect(csv).toContain(p.lastName);
      for (const value of [...Object.values(ADDRESS), ...Object.values(PLACE), "1990"])
        expect(csv).not.toContain(value);
    }
  });
});
