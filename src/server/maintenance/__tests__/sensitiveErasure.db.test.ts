import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/server/db";
import { sensitiveErasureCommand } from "@/server/maintenance/sensitiveErasure";
import { erasureOverdue } from "@/server/sensitive";
import { memoryStorage } from "@/server/storage/memory";
import {
  addContact,
  addDossier,
  breakPage,
  dossierAnswers,
  ERASED,
  filedDossier,
  FULL,
  held,
  LONG_AGO,
  SECRETS,
  sensitiveRows,
  setErasure,
  volunteer,
} from "@/test/db/erasures";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

/** `pnpm sensitive:erase` (ADR-084): people already here. Fictional data only. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const HOST = "base-fictive.test";
const PASSWORD = "mot-de-passe-fictif";
let storage = memoryStorage();
/** Everything printed or asked in a test. */
let output = "";

async function run(
  args: string[],
  options: { answer?: string; asked?: () => Promise<unknown>; on?: Db } = {},
) {
  const before = output.length;
  let questions = 0;
  const code = await sensitiveErasureCommand(options.on ?? db, args, {
    url: `postgresql://quelquun:${PASSWORD}@${HOST}:5433/binivol`,
    storage: () => storage,
    print: (line) => {
      output += `${line}\n`;
    },
    ask: async (question) => {
      questions += 1;
      output += `${question}\n`;
      await options.asked?.();
      return options.answer ?? args.find((a) => a.startsWith("--count="))?.slice(8) ?? "";
    },
  });
  return { code, questions, text: output.slice(before) };
}
const erase = (count: number, options: Parameters<typeof run>[1] = {}) =>
  run(["--write", `--count=${String(count)}`], options);

const openApplication = (personId: string) =>
  db.candidacy.create({ data: { personId, stage: "FIRST_CONTACT" } });

/** Only a birth on her page, as most people who came by the workbook. */
async function onlyBirth(options: Parameters<typeof volunteer>[1] = {}) {
  const personId = await volunteer(db, { contact: false, ...options });
  await db.personSensitive.update({
    where: { personId },
    data: { street: null, addressComplement: null, postalCode: null, city: null, country: null },
  });
  return personId;
}

/** One person for each reason to leave somebody alone. */
async function leftAlone() {
  const [minor, minorByDossier, unreadable, sent, draft, returning, pending, lost, noBirth] = [
    await volunteer(db, { birth: "2010-05-04" }),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
    await volunteer(db),
  ];
  await addDossier(db, minorByDossier, "VOID", dossierAnswers("2010-05-04"));
  await addDossier(db, unreadable, "VOID", dossierAnswers("04/05/1990"));
  await addDossier(db, sent, "SIGNED");
  await addDossier(db, draft, "DRAFT");
  await db.dossierLink.create({
    data: {
      personId: draft,
      tokenHash: "0".repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await openApplication(returning);
  await addDossier(db, pending, "COMPLETE");
  storage.files.delete((await filedDossier(db, storage, lost)).storageKey);
  await filedDossier(db, storage, noBirth, dossierAnswers(null));
  // No birth date anywhere: with a parental authorisation, without, and with a dossier.
  const unknown = [
    await volunteer(db, { birth: null }),
    await volunteer(db, { birth: null }),
    await volunteer(db, { birth: null }),
  ];
  await db.personSensitive.update({
    where: { personId: unknown[1] ?? "" },
    data: { parentalAuthorization: null },
  });
  await addDossier(db, unknown[2] ?? "", "COMPLETE", dossierAnswers(null));
  return [
    ...[minor, minorByDossier, unreadable, sent, draft, returning, pending, lost, noBirth],
    ...unknown,
  ];
}

beforeEach(async () => {
  await resetDatabase(db);
  await setErasure(db, "ON");
  storage = memoryStorage();
  output = "";
});

/** Whatever happens: numbers and reasons only. */
afterEach(async () => {
  for (const secret of [...SECRETS, PASSWORD, "quelquun"]) expect(output).not.toContain(secret);
  expect(output).not.toMatch(/\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2}|P-\d+|\d{11}[A-Z]/);
  for (const { id } of await db.person.findMany({ select: { id: true } }))
    expect(output).not.toContain(id);
});

describe("without option", () => {
  it("reads only, whatever the setting, and counts everybody apart", async () => {
    await volunteer(db);
    await filedDossier(db, storage, await volunteer(db));
    await leftAlone();
    const empty = await volunteer(db);
    await db.personSensitive.deleteMany({ where: { personId: empty } });
    await db.emergencyContact.deleteMany({ where: { personId: empty } });
    await volunteer(db, { nivol: null, person: { status: "CANDIDATE" } });
    for (const setting of ["ON", "OFF"]) {
      await setErasure(db, setting);
      const before = await sensitiveRows(db);
      const { code, questions, text } = await run([]);
      expect([code, questions]).toEqual([0, 0]);
      expect(await sensitiveRows(db)).toEqual(before);
      const name = new URL(resolveTestDatabaseUrl()).pathname.slice(1);
      expect(text).toContain(`Base : ${name}, sur l'hôte ${HOST}`);
      for (const line of [
        "Fiches avec un NIVOL : 15",
        "Déjà sans adresse, naissance ni personne à prévenir : 1",
        "Mineurs, rien n'est touché : 2",
        "Date de naissance illisible, à regarder à la main : 1",
        "Dossier en cours : 2",
        "Candidature en cours : 1",
        "Attestation pas encore rangée : 1",
        "Fichier de l'attestation introuvable ou différent : 1",
        "Dossier signé sans date de naissance : 1",
        "Naissance inconnue : 3",
        "Saisis-la, ou décide à part avec le responsable du projet.",
        "Adresses : 2",
        "Naissances : 2",
        "Personnes à prévenir : 2",
        "Sans dossier en ligne, donc sans attestation à ranger : 1",
        "2 fiches seraient modifiées.",
        "Rien n'est écrit.",
      ])
        expect(text).toContain(line);
    }
  });

  it("cannot write: the database itself refuses", async () => {
    await volunteer(db);
    const queries: string[] = [];
    const watched = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      await run([], { on: watched });
    } finally {
      await watched.$disconnect();
    }
    const begin = queries.findIndex((q) => /SET TRANSACTION.* READ ONLY/.test(q));
    const sensitive = queries.findIndex((q) => /person_sensitive|dossier_submissions/.test(q));
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(begin).toBeLessThan(sensitive);
  });
});

describe("--write", () => {
  it("erases exactly the people counted, one transaction each; twice changes nothing", async () => {
    const paper = await volunteer(db);
    const filed = await volunteer(db);
    const { submissionId } = await filedDossier(db, storage, filed);
    const others = await leftAlone();
    const rowsOf = async (ids: string[]) => ({
      pages: await db.personSensitive.findMany({
        where: { personId: { in: ids } },
        orderBy: { id: "asc" },
      }),
      contacts: await db.emergencyContact.findMany({
        where: { personId: { in: ids } },
        orderBy: { id: "asc" },
      }),
      dossiers: await db.dossierSubmission.findMany({
        where: { personId: { in: ids } },
        orderBy: { id: "asc" },
      }),
    });
    const before = await rowsOf(others);

    const { code, questions, text } = await erase(2);
    expect([code, questions]).toEqual([0, 1]);
    expect(await held(db, paper)).toEqual(ERASED);
    expect(await held(db, filed)).toEqual(ERASED);
    const { data } = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    expect(data).toEqual({
      identity: { lastName: "Fictif-Essai" },
      contact: { phone: "+33639981234" },
    });
    // Neither erased nor marked: the daily task must not touch them either.
    expect(await rowsOf(others)).toEqual(before);
    expect(text).toContain("Fiches effacées : 2 sur 2.");
    const audit = await db.auditLog.findMany({ where: { entity: "SensitiveErasure" } });
    expect(audit.map((a) => [a.actorLabel, a.newValue])).toEqual([
      ["CLI", ["adresse", "naissance", "personnes à prévenir"]],
      ["CLI", ["adresse", "naissance", "personnes à prévenir"]],
    ]);
    const versions = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(DISTINCT xmin::text) AS n FROM person_sensitive
      WHERE person_id IN (${paper}, ${filed})`;
    expect(Number(versions[0]?.n)).toBe(2);

    const after = await sensitiveRows(db);
    expect((await erase(2)).code).toBe(1);
    const again = await erase(0);
    expect(again.code).toBe(0);
    expect(again.text).toContain("Rien à faire.");
    expect(await sensitiveRows(db)).toEqual(after);
  });

  it("somebody erased before the people to notify were (ADR-093): only they go, the days stay", async () => {
    const personId = await volunteer(db);
    const { submissionId } = await filedDossier(db, storage, personId);
    expect((await erase(1)).code).toBe(0);
    // As the version before left her.
    const { addressErasedAt, birthErasedAt } = await db.personSensitive.update({
      where: { personId },
      data: { contactsErasedAt: null },
    });
    await addContact(db, personId);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    await db.dossierSubmission.update({
      where: { id: submissionId },
      data: { data: { ...(row.data as object), emergency: dossierAnswers().emergency } },
    });

    const { text } = await run([]);
    for (const line of ["Adresses : 0", "Naissances : 0", "Personnes à prévenir : 1"])
      expect(text).toContain(line);
    expect((await erase(1)).code).toBe(0);
    expect(await held(db, personId)).toEqual(ERASED);
    expect(await db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } })).toEqual({
      ...row,
      updatedAt: expect.any(Date) as Date,
    });
    const page = await db.personSensitive.findUniqueOrThrow({ where: { personId } });
    expect(page).toMatchObject({ addressErasedAt, birthErasedAt });
    expect(page.contactsErasedAt).not.toBeNull();
    expect((await run([])).text).toContain("0 fiches seraient modifiées.");
  });

  it("says which database, that a backup is needed and that nothing comes back, before it asks", async () => {
    await volunteer(db);
    const { text } = await erase(1, { answer: "" });
    const order = [HOST, "1 fiche serait modifiée.", "sauvegarde", "récupér", "Tape le nombre"];
    const places = order.map((words) => text.indexOf(words));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  const REFUSED: [string, string[], string | null, string][] = [
    ["the setting OFF", ["--write", "--count=1"], "OFF", "réglage"],
    ["the setting absent", ["--write", "--count=1"], null, "réglage"],
    ["no number", ["--write"], "ON", "Usage"],
    ["an empty number", ["--write", "--count="], "ON", "Usage"],
    ["a number that is not one", ["--write", "--count=1e0"], "ON", "Usage"],
    ["a number without --write", ["--count=1"], "ON", "Usage"],
    ["two numbers", ["--write", "--count=1", "--count=2"], "ON", "Usage"],
    ["an unknown option", ["--write", "--count=1", "--force"], "ON", "Usage"],
    ["a wrong number", ["--write", "--count=2"], "ON", "Rien n'est écrit"],
  ];
  it.each(REFUSED)("refused with %s: no question, nothing written", async (_, args, value, say) => {
    await volunteer(db);
    if (value === null) await db.setting.deleteMany({ where: { key: "SENSITIVE_ERASURE" } });
    else await setErasure(db, value);
    const before = await sensitiveRows(db);
    const { code, questions, text } = await run(args);
    expect([code, questions]).toEqual([1, 0]);
    expect(text).toContain(say);
    expect(await sensitiveRows(db)).toEqual(before);
  });

  it.each(["", "2", "oui", "1 "])("the answer « %s » is not the number", async (answer) => {
    const personId = await volunteer(db);
    const { code } = await erase(1, { answer });
    // Only spaces around are forgiven.
    expect(code).toBe(answer === "1 " ? 0 : 1);
    expect(await held(db, personId)).toEqual(answer === "1 " ? ERASED : FULL);
  });

  it("counted again under lock: somebody added or gone while it asked, refused", async () => {
    const first = await volunteer(db);
    let added = "";
    const more = await erase(1, { asked: async () => (added = await volunteer(db)) });
    expect(more.code).toBe(1);
    expect(more.text).toContain("ont changé depuis le comptage");
    const fewer = await erase(2, { asked: () => openApplication(added) });
    expect(fewer.code).toBe(1);
    expect(await held(db, first)).toEqual(FULL);
    expect(await held(db, added)).toEqual(FULL);
    // The same number, but somebody else.
    const swapped = await erase(1, {
      asked: async () => {
        await db.candidacy.deleteMany({ where: { personId: added } });
        await openApplication(first);
      },
    });
    expect(swapped.code).toBe(1);
    expect(await held(db, added)).toEqual(FULL);
  });

  it("the setting turned OFF while it asked: refused", async () => {
    const personId = await volunteer(db);
    const { code, text } = await erase(1, { asked: () => setErasure(db, "OFF") });
    expect(code).toBe(1);
    expect(text).toContain("Refusé");
    expect(await held(db, personId)).toEqual(FULL);
  });

  it("somebody is saving one of these people: refused, without waiting", async () => {
    const personId = await volunteer(db);
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR UPDATE`;
      const { code, text } = await erase(1);
      expect(code).toBe(1);
      expect(text).toContain("Quelqu'un enregistre");
    });
    expect(await held(db, personId)).toEqual(FULL);
  });

  /** Two people with a filed attestation, in the order of the command, and what happens before each. */
  async function between(event: (second: string) => Promise<unknown>) {
    const ids = [await volunteer(db), await volunteer(db)].sort();
    const [first = "", second = ""] = ids;
    await filedDossier(db, storage, first);
    const { storageKey } = await filedDossier(db, storage, second);
    const read = storage.get.bind(storage);
    let reads = 0;
    storage.get = async (key) => {
      // Read once to count, then once just before her own transaction.
      if (key === storageKey && ++reads === 2) await event(second);
      return read(key);
    };
    return { first, second, ...(await erase(2)) };
  }

  it("the setting turned OFF on the way: it stops, and says how many were done", async () => {
    const { first, second, code, text } = await between(() => setErasure(db, "OFF"));
    expect(code).toBe(1);
    expect(text).toContain("Arrêt : le réglage n'est plus activé.");
    expect(text).not.toContain("Laissées, elles");
    expect(text).toContain("Fiches effacées : 1 sur 2.");
    expect(await held(db, first)).toEqual(ERASED);
    expect(await held(db, second)).toEqual(FULL);
  });

  it("a person who is no longer ready when her turn comes is left alone, unmarked", async () => {
    const { first, second, code, text } = await between(openApplication);
    expect(code).toBe(0);
    expect(text).toContain("Fiches effacées : 1 sur 2.");
    expect(text).toContain("Laissées, elles ont changé entre-temps : 1");
    expect(await held(db, first)).toEqual(ERASED);
    expect(await held(db, second)).toEqual(FULL);
  });

  it("a birth corrected on the way, a minor after all: not even her address goes", async () => {
    const { second, text } = await between((personId) =>
      db.personSensitive.update({ where: { personId }, data: { birthDate: day("2010-05-04") } }),
    );
    expect(text).toContain("Fiches effacées : 1 sur 2.");
    expect(await held(db, second)).toEqual(FULL);
  });

  it("a dossier held by somebody at that moment: left alone, and the mark goes with the rest", async () => {
    let release: () => void = () => undefined;
    let holding: Promise<unknown> = Promise.resolve();
    const { second, text } = await between(async (personId) => {
      await new Promise<void>((locked) => {
        holding = db.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT id FROM dossier_submissions WHERE person_id = ${personId} FOR UPDATE`;
          locked();
          await new Promise<void>((done) => (release = done));
        });
      });
      setTimeout(() => {
        release();
      }, 1500);
    });
    await holding;
    expect(text).toContain("Fiches effacées : 1 sur 2.");
    expect(await held(db, second)).toEqual(FULL);
  });

  it("one failure: it stops there, says how many were done, and can be run again", async () => {
    const [first = "", second = "", third = ""] = [
      await volunteer(db),
      await volunteer(db),
      await volunteer(db),
    ].sort();
    const repair = await breakPage(db, second);
    let stopped;
    try {
      stopped = await erase(3);
    } finally {
      await repair();
    }
    expect(stopped.code).toBe(1);
    expect(stopped.text).toContain("Arrêt");
    expect(stopped.text).toContain("Fiches effacées : 1 sur 3.");
    expect(await held(db, first)).toEqual(ERASED);
    expect(await held(db, second)).toEqual(FULL);
    expect(await held(db, third)).toEqual(FULL);
    expect((await erase(2)).code).toBe(0);
    expect(await held(db, third)).toEqual(ERASED);
  });

  it("a mark already there, whole or narrow, gives way to one made by markForErasure", async () => {
    const personId = await volunteer(db, { mark: LONG_AGO });
    // An application closed after the mark: that mark covers nothing any more.
    await db.candidacy.create({
      data: {
        personId,
        stage: "ABANDONED",
        abandonReason: "OTHER",
        closedAt: day("2026-06-01"),
      },
    });
    expect((await erase(1)).code).toBe(0);
    expect(await held(db, personId)).toEqual(ERASED);
  });
});

describe("what is agreed is what goes", () => {
  const lines = (text: string) => text.split("\n").map((l) => l.trimEnd());
  const block = (text: string, first: string, length: number) => {
    const all = lines(text);
    const at = all.findIndex((l) => l.trim() === first);
    return all.slice(at, at + length).map((l) => l.trim());
  };

  it("says apart what the pages and the online dossiers hold", async () => {
    await onlyBirth();
    await filedDossier(db, storage, await onlyBirth());
    await addDossier(db, await onlyBirth(), "VOID", {
      contact: { street: "14 allée des Essais", city: "Villefictive" },
    });
    const { text } = await run([]);
    expect(block(text, "Adresses : 2", 9)).toEqual([
      "Adresses : 2",
      "Sur la fiche : 0",
      "Dans un dossier en ligne : 2",
      "Naissances : 3",
      "Sur la fiche : 3",
      "Dans un dossier en ligne : 1",
      "Personnes à prévenir : 1",
      "Sur la fiche : 0",
      "Dans un dossier en ligne : 1",
    ]);
  });

  /** A birth alone, everything with a filed dossier, and an adult whose birth is erased already. */
  async function three() {
    const alone = await onlyBirth();
    const full = await volunteer(db);
    const { submissionId } = await filedDossier(db, storage, full);
    const already = await volunteer(db, { birth: null });
    await db.personSensitive.update({
      where: { personId: already },
      data: { birthCity: null, birthDepartment: null, birthCountry: null, birthErasedAt: LONG_AGO },
    });
    return { alone, full, submissionId, already };
  }

  it("--births-only: counts the births, and nothing else goes", async () => {
    const { alone, full, submissionId, already } = await three();
    const minor = await volunteer(db, { birth: "2010-05-04" });
    const before = await sensitiveRows(db);
    const counted = await run(["--births-only"]);
    expect(counted.code).toBe(0);
    expect(await sensitiveRows(db)).toEqual(before);
    for (const line of [
      "Seulement les naissances : ni adresse, ni personne à prévenir.",
      "Naissances : 2",
      "2 fiches seraient modifiées.",
    ])
      expect(counted.text).toContain(line);
    expect(counted.text).not.toMatch(/Adresses :|Personnes à prévenir :/);
    // The number of the whole erasure is not hers.
    expect((await run([])).text).toContain("3 fiches seraient modifiées.");
    expect((await run(["--births-only", "--write", "--count=3"])).code).toBe(1);
    expect(await sensitiveRows(db)).toEqual(before);

    const { code, text } = await run(["--births-only", "--write", "--count=2"]);
    expect(code).toBe(0);
    expect(text).toContain("Fiches effacées : 2 sur 2.");
    expect(await held(db, alone)).toEqual(ERASED);
    expect(await held(db, full)).toEqual({ ...FULL, birth: false });
    expect(await held(db, already)).toEqual({ ...FULL, birth: false });
    expect(await held(db, minor)).toEqual(FULL);
    const { data } = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    const answers = dossierAnswers() as Record<string, unknown>;
    expect(data).toEqual({ ...answers, identity: { lastName: "Fictif-Essai" } });
    expect(await db.personSensitive.findUnique({ where: { personId: full } })).toMatchObject({
      addressErasedAt: null,
      contactsErasedAt: null,
      birthErasedAt: expect.any(Date) as Date,
    });
    const audit = await db.auditLog.findMany({ where: { entity: "SensitiveErasure" } });
    expect(audit.map((a) => a.newValue)).toEqual([["naissance"], ["naissance"]]);

    // The rest can still go one day, with its own agreement.
    expect((await run(["--births-only"])).text).toContain("0 fiches seraient modifiées.");
    expect((await run([])).text).toContain("2 fiches seraient modifiées.");
    expect((await erase(2)).code).toBe(0);
    expect(await held(db, full)).toEqual(ERASED);
    expect(await held(db, already)).toEqual(ERASED);
  });

  it("--births-only: a mark already there comes back as it was, the rest is still owed", async () => {
    const whole = await volunteer(db, { mark: LONG_AGO });
    const narrow = await volunteer(db, { mark: LONG_AGO });
    await db.candidacy.create({
      data: { personId: narrow, stage: "ABANDONED", abandonReason: "OTHER", closedAt: LONG_AGO },
    });
    expect((await run(["--births-only", "--write", "--count=2"])).code).toBe(0);
    for (const personId of [whole, narrow]) {
      expect(await held(db, personId)).toEqual({ ...FULL, birth: false, marked: true });
      const page = await db.personSensitive.findUniqueOrThrow({ where: { personId } });
      expect(page.erasureDueAt).toEqual(LONG_AGO);
    }
    expect(await erasureOverdue(db, whole)).toMatchObject({
      reason: "READY",
      address: true,
      birth: false,
      contacts: true,
    });
    expect((await erase(2)).code).toBe(0);
    for (const personId of [whole, narrow]) expect(await held(db, personId)).toEqual(ERASED);
  });

  it.each([
    [["--births-only", "--old-marks"]],
    [["--births-only", "--births-only"]],
    [["--births-only", "--write"]],
  ])("refused: %s", async (args) => {
    const personId = await volunteer(db);
    const { code, text } = await run(args);
    expect(code).toBe(1);
    expect(text).toContain("Usage");
    expect(await held(db, personId)).toEqual(FULL);
  });

  it("the same people, but one holds more than what was counted: refused", async () => {
    const personId = await onlyBirth();
    const { code, text } = await erase(1, { asked: () => addContact(db, personId) });
    expect(code).toBe(1);
    expect(text).toContain("ont changé depuis le comptage");
    expect((await held(db, personId)).birth).toBe(true);
    // Not a reason to refuse when only the births go.
    const only = await run(["--births-only", "--write", "--count=1"], {
      asked: () => addDossier(db, personId, "VOID", { contact: { city: "Villefictive" } }),
    });
    expect(only.code).toBe(0);
    expect(await held(db, personId)).toMatchObject({ birth: false, contacts: true });
  });

  it("one holds more when her turn comes: left alone", async () => {
    const [first = "", second = ""] = [await onlyBirth(), await onlyBirth()].sort();
    await filedDossier(db, storage, first, { identity: { birthDate: "1990-05-04" } });
    const { storageKey } = await filedDossier(db, storage, second, {
      identity: { birthDate: "1990-05-04" },
    });
    const read = storage.get.bind(storage);
    let reads = 0;
    storage.get = async (key) => {
      if (key === storageKey && ++reads === 2) await addContact(db, second);
      return read(key);
    };
    const { text } = await erase(2);
    expect(text).toContain("Fiches effacées : 1 sur 2.");
    expect(text).toContain("Laissées, elles ont changé entre-temps : 1");
    expect(await held(db, second)).toMatchObject({ birth: true, contacts: true, marked: false });
  });
});

describe("old import reports", () => {
  const issue = (message: string) => ({
    sheet: "Benevoles",
    row: 2,
    key: null,
    level: "warning",
    message,
  });
  const QUOTED = issue("Date de naissance : Date illisible « 32/05/1990 », laissée vide.");
  const OTHER = issue("Date vérif. B3 : Date illisible « 31/02/2026 », laissée vide.");
  const report = (issues: unknown[]) =>
    db.importRun.create({
      data: {
        actorLabel: "CLI",
        dryRun: true,
        status: "SUCCEEDED",
        fileName: "classeur-fictif.xlsx",
        fileSize: 1,
        fileSha256: "0".repeat(64),
        report: { file: { name: "classeur-fictif.xlsx" }, issues } as never,
      },
    });

  it("the text of an unreadable birth is counted, then masked, and nothing else", async () => {
    const run1 = await report([QUOTED, OTHER]);
    const run2 = await report([OTHER]);
    expect((await run([])).text).toContain("Rapports d'import qui citent une naissance : 1");
    const { code, text } = await erase(0);
    expect(code).toBe(0);
    expect(text).toContain("Rapports d'import masqués : 1.");
    const issues = async (id: string) =>
      ((await db.importRun.findUniqueOrThrow({ where: { id } })).report as { issues: unknown })
        .issues;
    expect(await issues(run1.id)).toEqual([
      issue("Date de naissance : Date illisible, laissée vide."),
      OTHER,
    ]);
    expect(await issues(run2.id)).toEqual([OTHER]);
    expect((await run([])).text).toContain("Rapports d'import qui citent une naissance : 0");
  });

  it("one more while it asked: refused, with both numbers, and nothing is written", async () => {
    const personId = await volunteer(db);
    const { id } = await report([QUOTED]);
    const more = { asked: () => report([QUOTED]) };
    const { code, text } = await erase(1, more);
    expect(code).toBe(1);
    expect(text).toContain(
      "Refusé : Rapports d'import qui citent une naissance : 1 au comptage, 2 maintenant. Relance sans option. Rien n'est écrit.",
    );
    const births = await run(["--write", "--count=1", "--births-only"], more);
    expect(births.text).toContain("2 au comptage, 3 maintenant.");
    expect(await held(db, personId)).toEqual(FULL);
    const kept = await db.importRun.findUniqueOrThrow({ where: { id } });
    expect((kept.report as { issues: unknown }).issues).toEqual([QUOTED]);
  });

  it("one more with the last person: she is erased, no report is masked, and it says so", async () => {
    await volunteer(db);
    const { id } = await report([OTHER]);
    await db.$executeRawUnsafe(`
      CREATE FUNCTION test_quote() RETURNS trigger AS $$
      BEGIN UPDATE import_runs SET report = jsonb_set(report::jsonb, '{issues}', '${JSON.stringify([QUOTED]).replaceAll("'", "''")}'); RETURN NULL; END
      $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER test_quote AFTER UPDATE ON person_sensitive
      FOR EACH ROW EXECUTE FUNCTION test_quote()`);
    try {
      const { code, text } = await erase(1);
      expect(code).toBe(1);
      expect(text).toContain("Fiches effacées : 1 sur 1.");
      expect(text).toContain("Les rapports d'import ne sont pas masqués.");
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER test_quote ON person_sensitive");
      await db.$executeRawUnsafe("DROP FUNCTION test_quote()");
    }
    const kept = await db.importRun.findUniqueOrThrow({ where: { id } });
    expect((kept.report as { issues: unknown }).issues).toEqual([QUOTED]);
    expect(await db.auditLog.count({ where: { field: "maskedBirths" } })).toBe(0);
  });

  it("not masked while the setting is OFF", async () => {
    await setErasure(db, "OFF");
    await report([QUOTED]);
    const before = await sensitiveRows(db);
    expect((await erase(0)).code).toBe(1);
    expect(await sensitiveRows(db)).toEqual(before);
  });

  it("not masked either when the setting goes OFF with the last person", async () => {
    await volunteer(db, {});
    const { id } = await report([QUOTED]);
    await db.$executeRawUnsafe(`
      CREATE FUNCTION test_turn_off() RETURNS trigger AS $$
      BEGIN UPDATE settings SET value = '"OFF"' WHERE key = 'SENSITIVE_ERASURE'; RETURN NULL; END
      $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER test_turn_off AFTER UPDATE ON person_sensitive
      FOR EACH ROW EXECUTE FUNCTION test_turn_off()`);
    try {
      const { code, text } = await erase(1);
      expect(code).toBe(1);
      expect(text).toContain("Fiches effacées : 1 sur 1.");
      expect(text).toContain("Les rapports d'import ne sont pas masqués.");
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER test_turn_off ON person_sensitive");
      await db.$executeRawUnsafe("DROP FUNCTION test_turn_off()");
    }
    const kept = await db.importRun.findUniqueOrThrow({ where: { id } });
    expect((kept.report as { issues: unknown }).issues).toEqual([QUOTED]);
  });
});

describe("--old-marks, after a rollback", () => {
  const closed = (personId: string, stage: "DONE" | "ABANDONED", at: Date) =>
    db.candidacy.create({
      data: {
        personId,
        stage,
        closedAt: at,
        ...(stage === "ABANDONED" ? { abandonReason: "OTHER" as const } : {}),
      },
    });

  it("counts, then clears the marks older than the last application, and erases nothing", async () => {
    await setErasure(db, "OFF");
    const MARK = day("2026-06-01");
    const old = [
      await volunteer(db, { mark: MARK }),
      await volunteer(db, { mark: MARK }),
      await volunteer(db, { mark: MARK }),
    ];
    await openApplication(old[0] ?? "");
    await closed(old[1] ?? "", "DONE", day("2026-07-01"));
    await closed(old[2] ?? "", "ABANDONED", day("2026-07-01"));
    const kept = [await volunteer(db, { mark: MARK }), await volunteer(db, { mark: MARK })];
    await closed(kept[0] ?? "", "DONE", day("2026-05-01"));
    // The mark of an abandoned return: the very instant of its closure.
    await closed(kept[1] ?? "", "ABANDONED", MARK);
    // Even with another application since: it covers what that return brought.
    await closed(kept[1] ?? "", "DONE", day("2026-07-01"));

    const before = await sensitiveRows(db);
    const dry = await run(["--old-marks"]);
    expect(dry.code).toBe(0);
    expect(dry.text).toContain("Fiches marquées : 5");
    expect(dry.text).toContain("Marques anciennes à retirer : 3");
    expect(await sensitiveRows(db)).toEqual(before);
    for (const args of [["--write"], ["--write", "--count=2"]])
      expect((await run(["--old-marks", ...args])).code).toBe(1);
    expect((await run(["--old-marks", "--write", "--count=3"], { answer: "" })).code).toBe(1);
    expect(await sensitiveRows(db)).toEqual(before);

    const { code, text } = await run(["--old-marks", "--write", "--count=3"]);
    expect(code).toBe(0);
    expect(text).toContain("Marques retirées : 3 sur 3.");
    for (const id of old) expect(await held(db, id)).toEqual(FULL);
    for (const id of kept) expect(await held(db, id)).toEqual({ ...FULL, marked: true });
    expect((await run(["--old-marks", "--write", "--count=0"])).code).toBe(0);
  });

  it("counted again before it writes", async () => {
    const personId = await volunteer(db, { mark: day("2026-06-01") });
    const { id } = await openApplication(personId);
    const { code } = await run(["--old-marks", "--write", "--count=1"], {
      asked: () => db.candidacy.delete({ where: { id } }),
    });
    expect(code).toBe(1);
    expect(await held(db, personId)).toEqual({ ...FULL, marked: true });
  });
});
