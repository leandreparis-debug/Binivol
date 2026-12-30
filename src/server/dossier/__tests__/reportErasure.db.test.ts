import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { DossierDraft } from "@/lib/dossierSchema";
import { withAudit } from "@/server/audit";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { eraseIfReady } from "@/server/sensitive";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { EMERGENCY_KEYS, REPORT_KEYS, SENSITIVE_KEYS, type ReportKey } from "../compare";
import { applyDossier, readDossierForReview } from "../store";

/** « Reporter dans la fiche » once the NIVOL is added (ADR-084). Fictional data only. */
const db = getTestDb();
const now = new Date("2027-01-02T10:00:00.000Z");
const ERASED = new Date("2026-12-01T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const LEFT_OUT =
  "L'adresse, la naissance et la personne à prévenir ne se reportent plus : le NIVOL est ajouté.";
const ADDRESS_LEFT_OUT = "L'adresse ne se reporte plus : le NIVOL est ajouté.";
const CORRECTED_LEFT_OUT =
  "L'adresse et la personne à prévenir ne se reportent plus : le NIVOL est ajouté.";
const CONTACT = { lastName: "Prochefictif", firstName: "Dominique", phone1: "+33639985678" };
const ADDRESS = { street: "12 allée des Essais", postalCode: "78999", city: "Villefictive" };
const PLACE = { birthCity: "Naissanceville", birthCountry: "Paysfictif" };
const KEYS: ReportKey[] = [...SENSITIVE_KEYS, "profession", "skills"];
let actor: Actor;

async function setting(value: string) {
  await db.setting.upsert({
    where: { key: "SENSITIVE_ERASURE" },
    create: { key: "SENSITIVE_ERASURE", value },
    update: { value },
  });
}

/** Somebody whose complete dossier says `birthDate`; `page`: her sensitive row, if any. */
async function dossierOf(options: {
  nivol?: string | null;
  birthDate?: string;
  page?: Partial<Prisma.PersonSensitiveUncheckedCreateInput>;
  crf?: DossierDraft["crf"];
}) {
  const { id: personId } = await makePerson(db, {
    status: options.nivol ? "ACTIVE" : "CANDIDATE",
    nivol: options.nivol ?? null,
  });
  if (options.page) await db.personSensitive.create({ data: { personId, ...options.page } });
  const submission = await db.dossierSubmission.create({
    data: {
      personId,
      status: "COMPLETE",
      submittedAt: ERASED,
      schemaVersion: 4,
      data: {
        identity: {
          lastName: "Fictif",
          firstName: "Lina",
          birthDate: options.birthDate ?? "1990-05-04",
          ...PLACE,
        },
        contact: { ...ADDRESS, country: "Francefictive" },
        ...(options.crf ? { crf: options.crf } : {}),
        profile: { profession: "Testeuse", skills: [{ label: "Cuisine" }] },
      },
    },
  });
  return { personId, submissionId: submission.id };
}

const report = (ids: { personId: string; submissionId: string }, keys = KEYS) =>
  applyDossier(db, actor, { ...ids, keys }, now);
const page = (personId: string) => db.personSensitive.findUnique({ where: { personId } });
const reported = async (submissionId: string) =>
  (
    await db.auditLog.findFirstOrThrow({
      where: { entityId: submissionId, field: "reportedToPage" },
    })
  ).newValue;

beforeEach(async () => {
  await resetDatabase(db);
  const user = await makeUser(db);
  actor = { userId: user.id, name: user.name, profiles: new Set() } as unknown as Actor;
});

describe("« Reporter dans la fiche », setting OFF and nothing erased", () => {
  it.each(["1990-05-04", "2010-05-04"])("as before, with a NIVOL too (%s)", async (birthDate) => {
    await setting("OFF");
    const ids = await dossierOf({
      nivol: testNivol(),
      birthDate,
      page: { street: "Ancienne", erasureDueAt: ERASED },
    });
    // Seven values of the page (no department, no complement), the profession, the skill.
    expect(await report(ids)).toEqual({ written: 9, leftOut: null });
    expect(await page(ids.personId)).toMatchObject({
      ...ADDRESS,
      ...PLACE,
      birthDate: day(birthDate),
      erasureDueAt: ERASED,
    });
    expect(await reported(ids.submissionId)).toEqual({ fields: [...KEYS].sort() });
  });
});

describe("a NIVOL typed by the candidate", () => {
  it("stays a declaration: never her NIVOL, and it erases nothing", async () => {
    await setting("ON");
    const nivol = testNivol();
    const ids = await dossierOf({ crf: { alreadyVolunteer: true, hasNivol: true, nivol } });
    const facts = await loadPersonFacts(db, ids.personId);
    if (!facts) throw new Error("facts");
    const review = await readDossierForReview(db, actor, ids.personId, facts, now);
    expect(review?.rows.find((r) => r.key === "nivol")).toMatchObject({
      proposed: nivol,
      reportable: false,
    });
    // Everything reported, and the declaration asked for by hand.
    const keys = [...REPORT_KEYS, "nivol"] as ReportKey[];
    expect((await report(ids, keys)).leftOut).toBeNull();

    const person = await db.person.findUniqueOrThrow({ where: { id: ids.personId } });
    expect(person).toMatchObject({ nivol: null, crfEmail: null, status: "CANDIDATE" });
    expect(await page(ids.personId)).toMatchObject({
      ...ADDRESS,
      birthDate: day("1990-05-04"),
      erasureDueAt: null,
      addressErasedAt: null,
      birthErasedAt: null,
    });
    const outcome = await withAudit(db, { userId: null }, (tx, audit) =>
      eraseIfReady(tx, audit, ids.personId, null, now),
    );
    expect(outcome).toEqual({ status: "UNMARKED" });
    // It is still in the dossier, for the responsible who creates the page in Gaia.
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: ids.submissionId } });
    expect(row.data).toMatchObject({ crf: { nivol } });
  });
});

describe("« Reporter dans la fiche », NIVOL added, setting ON or already erased", () => {
  it.each([
    ["ON", {}],
    ["OFF", { addressErasedAt: ERASED, birthErasedAt: ERASED }],
    ["OFF", { addressErasedAt: ERASED }],
  ])("%s %o: address and birth are left out, the rest is written", async (value, erased) => {
    await setting(value);
    const ids = await dossierOf({ nivol: testNivol(), page: erased });
    const before = await page(ids.personId);
    expect(await report(ids)).toEqual({ written: 2, leftOut: LEFT_OUT });
    expect(await page(ids.personId)).toEqual(before);
    expect(await db.person.findUniqueOrThrow({ where: { id: ids.personId } })).toMatchObject({
      profession: "Testeuse",
    });
    expect(await db.personSkill.count({ where: { personId: ids.personId } })).toBe(1);
    // The journal says what was reported, not what was asked.
    expect(await reported(ids.submissionId)).toEqual({ fields: ["profession", "skills"] });
  });

  it("without a page, none is created", async () => {
    await setting("ON");
    const ids = await dossierOf({ nivol: testNivol() });
    expect(await report(ids, ["birthDate", "street"])).toEqual({ written: 0, leftOut: LEFT_OUT });
    expect(await page(ids.personId)).toBeNull();
  });

  it("nothing is said when neither was asked", async () => {
    await setting("ON");
    const ids = await dossierOf({ nivol: testNivol() });
    expect(await report(ids, ["profession"])).toEqual({ written: 1, leftOut: null });
  });

  it("a minor's birth is accepted, date and place; her address is not", async () => {
    await setting("ON");
    const ids = await dossierOf({
      nivol: testNivol(),
      birthDate: "2010-05-04",
      page: { addressErasedAt: ERASED, birthErasedAt: ERASED },
    });
    // Date, city and country of birth, the profession, the skill.
    expect(await report(ids)).toEqual({ written: 5, leftOut: ADDRESS_LEFT_OUT });
    expect(await page(ids.personId)).toMatchObject({
      ...PLACE,
      birthDate: day("2010-05-04"),
      street: null,
      addressErasedAt: ERASED,
      // An erased birth means an adult.
      birthErasedAt: null,
      // Only the import marks a minor's birth.
      erasureDueAt: null,
    });
  });

  it.each([
    ["year 0201", new Date("0201-05-04T00:00:00.000Z")],
    ["2010, a minor", day("2010-05-04")],
  ])("%s on the page, an adult in the dossier: corrected, the mark as it was", async (_, wrong) => {
    await setting("ON");
    for (const erasureDueAt of [null, ERASED]) {
      const ids = await dossierOf({
        nivol: testNivol(),
        page: { birthDate: wrong, erasureDueAt },
      });
      // The place alone corrects nothing.
      expect(await report(ids, ["birthCity"])).toMatchObject({ written: 0 });
      expect(await report(ids, ["birthDate", "street"])).toEqual({
        written: 1,
        leftOut: CORRECTED_LEFT_OUT,
      });
      expect(await page(ids.personId)).toMatchObject({
        birthDate: day("1990-05-04"),
        street: null,
        erasureDueAt,
      });
    }
  });

  it("18 years old today in Paris: left out", async () => {
    await setting("ON");
    const ids = await dossierOf({ nivol: testNivol(), birthDate: "2009-01-02" });
    expect(await report(ids, ["birthDate"])).toEqual({ written: 0, leftOut: LEFT_OUT });
  });

  it("a candidate without a NIVOL: everything is reported, and no longer said erased", async () => {
    await setting("ON");
    const ids = await dossierOf({ page: { addressErasedAt: ERASED, birthErasedAt: ERASED } });
    expect(await report(ids, ["street", "birthDate"])).toEqual({ written: 2, leftOut: null });
    expect(await page(ids.personId)).toMatchObject({
      street: ADDRESS.street,
      birthDate: day("1990-05-04"),
      addressErasedAt: null,
      birthErasedAt: null,
    });
  });
});

describe("the person to notify (ADR-093)", () => {
  /** The dossier also names somebody to notify. */
  async function withContact(options: Parameters<typeof dossierOf>[0]) {
    const ids = await dossierOf(options);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: ids.submissionId } });
    await db.dossierSubmission.update({
      where: { id: row.id },
      data: { data: { ...(row.data as object), emergency: CONTACT } },
    });
    return ids;
  }
  const contacts = (personId: string) => db.emergencyContact.count({ where: { personId } });
  const reviewed = async (personId: string) => {
    const facts = await loadPersonFacts(db, personId);
    if (!facts) throw new Error("facts");
    const review = await readDossierForReview(db, actor, personId, facts, now);
    return review?.rows.filter((r) => r.target === "emergency" && r.proposed);
  };

  it.each([
    ["ON", {}],
    ["OFF", { addressErasedAt: ERASED, birthErasedAt: ERASED }],
    ["OFF", { contactsErasedAt: ERASED }],
  ])("%s %o, an adult: never written back, nor offered", async (value, erased) => {
    await setting(value);
    const ids = await withContact({ nivol: testNivol(), page: erased });
    expect((await reviewed(ids.personId))?.map((r) => r.reportable)).toEqual([false, false, false]);
    expect(await report(ids, [...EMERGENCY_KEYS])).toEqual({ written: 0, leftOut: LEFT_OUT });
    expect(await contacts(ids.personId)).toBe(0);
  });

  it.each([
    ["the dossier", "2010-05-04", {}, true],
    // The screen offers the adult's date too: her contacts are not offered beside it.
    ["the page", "1990-05-04", { birthDate: day("2010-05-04") }, false],
  ])("a minor, says %s: written until she is 18", async (_, birthDate, onPage, offered) => {
    await setting("ON");
    const ids = await withContact({ nivol: testNivol(), birthDate, page: onPage });
    expect((await reviewed(ids.personId))?.map((r) => r.reportable)).toContain(offered);
    expect(await report(ids, [...EMERGENCY_KEYS])).toMatchObject({ leftOut: null });
    expect(await contacts(ids.personId)).toBe(1);
  });

  it("the same report corrects a minor's date to an adult's: her contacts are left out", async () => {
    await setting("ON");
    const ids = await withContact({
      nivol: testNivol(),
      page: { birthDate: day("2010-05-04") },
    });
    expect(await report(ids, ["birthDate", ...EMERGENCY_KEYS])).toMatchObject({ written: 1 });
    expect(await contacts(ids.personId)).toBe(0);
  });

  it("a candidate without a NIVOL: written, and no longer said erased", async () => {
    await setting("ON");
    const ids = await withContact({ page: { contactsErasedAt: ERASED } });
    expect(await report(ids, [...EMERGENCY_KEYS])).toEqual({ written: 3, leftOut: null });
    expect(await contacts(ids.personId)).toBe(1);
    expect(await page(ids.personId)).toMatchObject({ contactsErasedAt: null });
  });

  it("OFF and nothing erased: as before", async () => {
    await setting("OFF");
    const ids = await withContact({ nivol: testNivol() });
    expect(await report(ids, [...EMERGENCY_KEYS])).toEqual({ written: 3, leftOut: null });
  });
});

describe("« Reporter dans la fiche » while an erasure is under way", () => {
  it("waits behind the application without holding the person (common lock order)", async () => {
    await setting("ON");
    const ids = await dossierOf({});
    const { id } = await db.candidacy.create({
      data: { personId: ids.personId, stage: "FIRST_CONTACT" },
    });
    let reporting: ReturnType<typeof report> | undefined;
    const free = await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM candidacies WHERE id = ${id} FOR UPDATE`;
        reporting = report(ids, ["profession"]);
        await expect
          .poll(
            async () =>
              (
                await db.$queryRaw<{ n: number }[]>`
                  SELECT count(*)::int AS n FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock'`
              )[0]?.n,
            { timeout: 15_000 },
          )
          .toBe(1);
        return tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM persons WHERE id = ${ids.personId} FOR UPDATE SKIP LOCKED`;
      },
      { timeout: 20_000 },
    );
    expect(free).toHaveLength(1);
    expect(await reporting).toEqual({ written: 1, leftOut: null });
  });

  it("waits for the NIVOL being added, then reports nothing of what was erased; no deadlock", async () => {
    await setting("ON");
    const ids = await dossierOf({
      page: { ...ADDRESS, birthDate: day("1990-05-04"), erasureDueAt: ERASED },
    });
    let release: () => void = () => undefined;
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const mayGo = new Promise<void>((resolve) => (release = resolve));
    const erasing = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${ids.personId} FOR UPDATE`;
        await tx.person.update({ where: { id: ids.personId }, data: { nivol: testNivol() } });
        locked();
        await mayGo;
        // Void for a moment: no attestation to wait for.
        await tx.dossierSubmission.update({
          where: { id: ids.submissionId },
          data: { status: "VOID" },
        });
        const outcome = await withAudit(tx, { userId: null }, (t, audit) =>
          eraseIfReady(t, audit, ids.personId, null, now),
        );
        await tx.dossierSubmission.update({
          where: { id: ids.submissionId },
          data: { status: "COMPLETE" },
        });
        return outcome;
      },
      { timeout: 20_000 },
    );
    await isLocked;
    const reporting = report(ids, ["street", "birthDate", "skills"]);
    await expect
      .poll(
        async () =>
          (
            await db.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`
          )[0]?.n,
        { timeout: 15_000 },
      )
      .toBe(1);
    release();
    expect(await erasing).toMatchObject({ status: "DONE", address: true, birth: true });
    expect(await reporting).toEqual({ written: 1, leftOut: LEFT_OUT });
    expect(await page(ids.personId)).toMatchObject({ street: null, birthDate: null });
  });
});

describe("the review offers only what can be written", () => {
  const PLACE_KEYS = ["birthDate", "birthCity", "birthCountry"];
  const ADDRESS_KEYS = ["street", "postalCode", "city", "country"];
  async function offered(ids: { personId: string }) {
    const facts = await loadPersonFacts(db, ids.personId);
    if (!facts) throw new Error("facts");
    const review = await readDossierForReview(db, actor, ids.personId, facts, now);
    const rows = (review?.rows ?? []).filter((r) => r.target === "sensitive" && r.proposed);
    return {
      leftOut: review?.leftOut,
      open: rows.filter((r) => r.reportable && r.defaultChecked).map((r) => r.key),
      closed: rows.filter((r) => !r.reportable && !r.defaultChecked).map((r) => r.key),
      others: review?.rows.filter((r) => r.key === "profession").map((r) => r.reportable),
    };
  }

  it.each([
    ["OFF", testNivol(), "1990-05-04"],
    ["ON", null, "1990-05-04"],
  ])("%s, NIVOL %s: everything, as before", async (value, nivol, birthDate) => {
    await setting(value);
    expect(await offered(await dossierOf({ nivol, birthDate }))).toEqual({
      leftOut: null,
      open: [...PLACE_KEYS, ...ADDRESS_KEYS],
      closed: [],
      others: [true],
    });
  });

  it("ON, or already erased: neither the address nor an adult's birth", async () => {
    for (const [value, page] of [
      ["ON", {}],
      ["OFF", { addressErasedAt: ERASED }],
    ] as const) {
      await setting(value);
      expect(await offered(await dossierOf({ nivol: testNivol(), page }))).toEqual({
        leftOut: LEFT_OUT,
        open: [],
        closed: [...PLACE_KEYS, ...ADDRESS_KEYS],
        others: [true],
      });
    }
  });

  it("a minor: her birth, not her address", async () => {
    await setting("ON");
    const ids = await dossierOf({ nivol: testNivol(), birthDate: "2010-05-04" });
    expect(await offered(ids)).toEqual({
      leftOut: ADDRESS_LEFT_OUT,
      open: PLACE_KEYS,
      closed: ADDRESS_KEYS,
      others: [true],
    });
  });
});
