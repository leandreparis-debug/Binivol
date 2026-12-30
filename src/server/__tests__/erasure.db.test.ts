import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { SubmissionStatus } from "@/generated/prisma/enums";
import type { DossierDraft } from "@/lib/dossierSchema";
import { makePerson, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { withAudit } from "../audit";
import type { DbOrTx } from "../db";
import { attestationFiled, type FiledAttestation } from "../dossier/signing";
import { eraseDossierAnswers, latestDossierId, saveDraft, submitDraft } from "../dossier/store";
import { sha256 } from "../pdf/templates";
import {
  enterAgain,
  eraseIfReady,
  erasureAnnouncement,
  erasureOverdue,
  markForErasure,
  unmarkErasure,
} from "../sensitive";
import { memoryStorage } from "../storage/memory";

/**
 * The only function able to erase an address and a birth. Fictional data only.
 * The clock is given: `now` is 2 January 2027 in Paris.
 */
const db = getTestDb();
const now = new Date("2027-01-02T10:00:00.000Z");
const birthday18 = new Date("2028-05-04T08:00:00.000Z");
const ACTOR = { userId: null, label: "Test" };
const MARK = new Date("2027-01-01T08:00:00.000Z");
const ADULT = "1990-05-04";
const MINOR = "2010-05-04";
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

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
const PHONE = "+33639981234";
/** The address of the parent to notify: goes with that person (ADR-093). */
const PARENT = { street: "9 rue du Parent", postalCode: "78000", city: "V", country: "France" };
/** Everything that must never be read outside the two tables. */
const VALUES = [...Object.values(ADDRESS), ...Object.values(PLACE), ADULT, MINOR];

const NO_ADDRESS = {
  street: null,
  addressComplement: null,
  postalCode: null,
  city: null,
  country: null,
};
const NO_PARENT = { parentalAuthorization: false, parentalAuthorizationDate: null };
const NO_BIRTH = { birthDate: null, birthCity: null, birthDepartment: null, birthCountry: null };

/** Every section of a dossier, with an address of somebody else. */
function answers(birthDate: string | null = ADULT) {
  return {
    identity: {
      civility: "MME",
      lastName: "Fictif",
      firstName: "Lina",
      ...(birthDate ? { birthDate } : {}),
      ...PLACE,
    },
    contact: { ...ADDRESS, phone: "+33639981234", email: "lina@exemple.test" },
    crf: { hasNivol: false, activities: ["Secourisme"] },
    emergency: { lastName: "Fictif", address: "9 rue du Parent", postalCode: "78000", city: "V" },
    guardian: { lastName: "Fictif", firstName: "Dominique", email: "parent@exemple.test" },
    profile: { skills: [{ label: "Cuisine" }], profession: "Testeuse", hasLicense: false },
    consent: { rgpd: true },
    structure: "Unité locale de Versailles",
  };
}

/** The same answers once the nine keys are gone, and the contacts with an adult's birth. */
function without(what: { address?: boolean; birth?: boolean }, data = answers()) {
  const copy = structuredClone(data) as {
    contact: Record<string, unknown>;
    identity: Record<string, unknown>;
  };
  for (const key of what.address ? Object.keys(ADDRESS) : [])
    Reflect.deleteProperty(copy.contact, key);
  for (const key of what.birth ? ["birthDate", ...Object.keys(PLACE)] : [])
    Reflect.deleteProperty(copy.identity, key);
  if (what.birth) Reflect.deleteProperty(copy, "emergency");
  return copy;
}

async function setting(value: Prisma.InputJsonValue) {
  await db.setting.upsert({
    where: { key: "SENSITIVE_ERASURE" },
    create: { key: "SENSITIVE_ERASURE", value },
    update: { value },
  });
}

/** An integrated volunteer with a full page, already marked. */
async function volunteer(
  options: {
    birth?: string | null;
    marked?: boolean;
    page?: Partial<Prisma.PersonSensitiveUncheckedCreateInput>;
  } = {},
) {
  const nivol = testNivol();
  const person = await makePerson(db, { status: "ACTIVE", nivol });
  const birth = options.birth === undefined ? ADULT : options.birth;
  await db.personSensitive.create({
    data: {
      personId: person.id,
      ...ADDRESS,
      ...PLACE,
      birthDate: birth ? day(birth) : null,
      b3CheckedAt: day("2026-02-03"),
      parentalAuthorization: true,
      parentalAuthorizationDate: day("2026-02-01"),
      erasureDueAt: options.marked === false ? null : MARK,
      ...options.page,
    },
  });
  return { personId: person.id, nivol };
}

const submit = (
  personId: string,
  status: SubmissionStatus,
  data: Prisma.InputJsonValue = answers(),
  more: Partial<Prisma.DossierSubmissionUncheckedCreateInput> = {},
) =>
  db.dossierSubmission.create({
    data: {
      personId,
      status,
      data,
      schemaVersion: 4,
      ...(status === "COMPLETE" ? { completedAt: MARK, submittedAt: MARK } : {}),
      ...more,
    },
  });

/** A complete dossier whose attestation was made with the NIVOL, stored and recorded. */
async function filedDossier(
  personId: string,
  nivol: string,
  data: Prisma.InputJsonValue = answers(),
) {
  const storage = memoryStorage();
  const submission = await submit(personId, "COMPLETE", data);
  const bytes = Buffer.from(`%PDF attestation ${nivol}`);
  const storageKey = `documents/${submission.id}.pdf`;
  await storage.put(storageKey, bytes, "application/pdf");
  const document = await db.document.create({
    data: {
      personId,
      kind: "APTITUDE",
      copy: "UL",
      storageKey,
      fileName: "FICTIF-Lina-Aptitude.pdf",
      mimeType: "application/pdf",
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      submissionId: submission.id,
    },
  });
  await db.signature.create({
    data: {
      submissionId: submission.id,
      signerRole: "VOLUNTEER",
      signerName: "Lina Fictif",
      typedName: "Lina Fictif",
      method: "DOSSIER_LINK",
      signedAt: MARK,
      documentHashes: { [`FICTIF-Lina-Aptitude.pdf (NIVOL ${nivol})`]: document.sha256 },
    },
  });
  const filed = { documentId: document.id, sha256: document.sha256 };
  return { storage, submission, document, filed };
}

const erase = (personId: string, filed: FiledAttestation | null = null, at = now) =>
  withAudit(db, ACTOR, (tx, audit) => eraseIfReady(tx, audit, personId, filed, at));

const page = (personId: string) => db.personSensitive.findUniqueOrThrow({ where: { personId } });

/** Both tables and the audit, as text: byte for byte. */
async function everything() {
  const rows = await db.$queryRaw<{ row: string }[]>`
    SELECT t::text AS row FROM person_sensitive t
    UNION ALL SELECT t::text FROM dossier_submissions t
    UNION ALL SELECT t::text FROM audit_logs t ORDER BY 1`;
  return rows.map((r) => r.row);
}

beforeEach(async () => {
  await resetDatabase(db);
  await setting("ON");
});

describe("eraseIfReady: what goes", () => {
  it("an adult without a dossier loses address and birth, and the mark", async () => {
    const { personId } = await volunteer();
    expect(await erase(personId)).toEqual({
      status: "DONE",
      address: true,
      birth: true,
      contacts: false,
      keepUntil: null,
    });
    expect(await page(personId)).toMatchObject({
      ...NO_ADDRESS,
      ...NO_BIRTH,
      addressErasedAt: now,
      birthErasedAt: now,
      erasureDueAt: null,
    });
  });

  it("parental authorisation and B3 stay", async () => {
    const { personId } = await volunteer();
    await erase(personId);
    expect(await page(personId)).toMatchObject({
      b3CheckedAt: day("2026-02-03"),
      parentalAuthorization: true,
      parentalAuthorizationDate: day("2026-02-01"),
    });
  });

  it("nine keys leave every dossier, all other answers stay equal", async () => {
    const { personId, nivol } = await volunteer();
    const { filed } = await filedDossier(personId, nivol);
    await submit(personId, "VOID");
    await submit(personId, "COMPLETE", answers(), {
      completedAt: new Date(MARK.getTime() - 86_400_000),
    });
    await submit(personId, "DRAFT");
    // Two sections the current shape no longer reads: the keys go all the same.
    const unreadable = { ...answers(), contact: { ...ADDRESS, phone: 12 }, unknown: { a: 1 } };
    const old = await submit(personId, "VOID", unreadable, { schemaVersion: 1 });
    const other = await volunteer();
    const untouched = await submit(other.personId, "COMPLETE");

    expect(await erase(personId, filed)).toMatchObject({ status: "DONE" });

    const rows = await db.dossierSubmission.findMany({ where: { personId } });
    expect(rows).toHaveLength(5);
    for (const row of rows.filter((r) => r.id !== old.id))
      expect(row.data).toEqual(without({ address: true, birth: true }));
    expect(rows.find((r) => r.id === old.id)?.data).toEqual({
      ...without({ birth: true }),
      contact: { phone: 12 },
      unknown: { a: 1 },
    });
    expect(await db.dossierSubmission.findUniqueOrThrow({ where: { id: untouched.id } })).toEqual(
      untouched,
    );
  });

  it("only the page and the dossiers change, and not the date of the dossiers", async () => {
    const { personId, nivol } = await volunteer();
    const { filed, submission } = await filedDossier(personId, nivol);
    await erase(personId, filed);
    const after = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submission.id } });
    expect(after).toEqual({ ...submission, data: without({ address: true, birth: true }) });
  });

  it("the latest dossier is still the latest", async () => {
    const { personId, nivol } = await volunteer();
    const { filed } = await filedDossier(personId, nivol);
    const recent = await submit(personId, "DRAFT", { identity: { firstName: "Lina" } });
    const latest = () =>
      db.dossierSubmission.findFirstOrThrow({
        where: { personId },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });
    expect((await latest()).id).toBe(recent.id);
    await erase(personId, filed);
    expect((await latest()).id).toBe(recent.id);
    expect(await latestDossierId(db, personId)).toBe(recent.id);
  });

  it("a flat old dossier and empty ones are untouched, and do not stop the erasure", async () => {
    const { personId } = await volunteer();
    const flat = { firstName: "Lina", lastName: "Fictif", email: "l@exemple.test", phone: "06" };
    const rows = [];
    for (const data of [flat, [], { contact: [], identity: "" }])
      rows.push(await submit(personId, "VOID", data, { schemaVersion: 0 }));
    expect(await erase(personId)).toMatchObject({ status: "DONE" });
    for (const row of rows)
      expect(await db.dossierSubmission.findUniqueOrThrow({ where: { id: row.id } })).toEqual(row);
  });

  it("nothing was there: no date of erasure, the mark goes", async () => {
    const { personId } = await volunteer({
      birth: null,
      page: { ...NO_ADDRESS, ...NO_BIRTH, ...NO_PARENT },
    });
    expect(await erase(personId)).toMatchObject({ status: "DONE", address: false, birth: false });
    expect(await page(personId)).toMatchObject({
      addressErasedAt: null,
      birthErasedAt: null,
      erasureDueAt: null,
    });
    expect(await db.auditLog.count({ where: { entity: "SensitiveErasure" } })).toBe(0);
  });

  it("no date anywhere but a place: the place goes and it is dated", async () => {
    const { personId } = await volunteer({ birth: null, page: NO_PARENT });
    await submit(personId, "VOID", answers(null));
    expect(await erase(personId)).toMatchObject({ address: true, birth: true });
    expect(await page(personId)).toMatchObject({ ...NO_BIRTH, birthErasedAt: now });
  });

  describe("no date anywhere, but something says that a parent was needed", () => {
    const PARENTS: [string, (personId: string) => Promise<unknown>][] = [
      [
        "a parental authorisation on the page",
        (personId) =>
          db.personSensitive.update({ where: { personId }, data: { parentalAuthorization: true } }),
      ],
      [
        "only its date",
        (personId) =>
          db.personSensitive.update({
            where: { personId },
            data: { parentalAuthorizationDate: MARK },
          }),
      ],
      [
        "its scan among the documents",
        (personId) =>
          db.document.create({
            data: {
              personId,
              kind: "PARENTAL_AUTH",
              storageKey: `documents/parent-${personId}.pdf`,
              fileName: "autorisation.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1,
              sha256: "0".repeat(64),
            },
          }),
      ],
      [
        "the signature of a parent",
        async (personId) => {
          const { id: submissionId } = await submit(personId, "VOID", answers(null));
          await db.signature.create({
            data: {
              submissionId,
              signerRole: "PARENT",
              signerName: "Dominique Fictif",
              typedName: "Dominique Fictif",
              method: "DOSSIER_LINK",
              signedAt: MARK,
              documentHashes: {},
            },
          });
        },
      ],
    ];

    it.each(PARENTS)("%s: everything stays, she is never said to be an adult", async (_, add) => {
      const { personId } = await volunteer({ birth: null, page: NO_PARENT });
      await add(personId);
      const before = await page(personId);
      expect(await erase(personId)).toEqual({ status: "WAITING", reason: "BIRTH_UNKNOWN" });
      expect(await page(personId)).toEqual(before);
      expect(await erasureOverdue(db, personId, now)).toMatchObject({
        reason: "BIRTH_UNKNOWN",
        address: true,
        birth: true,
      });
      expect(await erasureAnnouncement(db, personId, now)).toBe("BIRTH_UNKNOWN");
      // Entered: a minor keeps her birth, an adult keeps nothing.
      await db.personSensitive.update({ where: { personId }, data: { birthDate: day(MINOR) } });
      expect(await erase(personId)).toMatchObject({ address: true, birth: false });
      await db.personSensitive.update({ where: { personId }, data: { birthDate: day(ADULT) } });
      expect(await erase(personId)).toMatchObject({ address: false, birth: true });
    });

    it("her birth was erased: she was an adult, nothing waits", async () => {
      const { personId } = await volunteer({
        page: { ...NO_BIRTH, birthErasedAt: MARK },
      });
      expect(await erase(personId)).toMatchObject({ status: "DONE", address: true });
    });
  });

  it("a value held by a dossier only is dated too", async () => {
    const { personId } = await volunteer({ birth: null, page: { ...NO_ADDRESS, ...NO_BIRTH } });
    await submit(personId, "VOID");
    expect(await erase(personId)).toMatchObject({ address: true, birth: true });
    expect(await page(personId)).toMatchObject({ addressErasedAt: now, birthErasedAt: now });
  });

  it("what comes back later is erased again, with its own date; the other date stays", async () => {
    const { personId } = await volunteer();
    await erase(personId);
    const later = new Date("2027-06-01T10:00:00.000Z");
    await db.personSensitive.update({
      where: { personId },
      data: { city: ADDRESS.city, erasureDueAt: later },
    });
    expect(await erase(personId, null, later)).toMatchObject({ address: true, birth: false });
    expect(await page(personId)).toMatchObject({
      city: null,
      addressErasedAt: later,
      birthErasedAt: now,
    });
  });
});

describe("eraseIfReady: exactly these fields, for her alone", () => {
  /** Every full row that belongs to a person. */
  async function rowsOf(personId: string) {
    const where = { personId };
    const orderBy = { id: "asc" as const };
    return {
      person: await db.person.findUniqueOrThrow({ where: { id: personId } }),
      page: await page(personId),
      dossiers: await db.dossierSubmission.findMany({ where, orderBy }),
      contacts: await db.emergencyContact.findMany({ where, orderBy }),
      documents: await db.document.findMany({ where, orderBy }),
      signatures: await db.signature.findMany({ where: { submission: where }, orderBy }),
      links: await db.dossierLink.findMany({ where, orderBy }),
      candidacies: await db.candidacy.findMany({ where, orderBy }),
    };
  }

  /** Something in every table: two dossiers, the parental authorisation, a parent to notify. */
  async function fullPerson(birth: string) {
    const { personId, nivol } = await volunteer({ birth });
    const { filed } = await filedDossier(personId, nivol, answers(birth));
    await submit(personId, "VOID", answers(birth));
    await db.emergencyContact.create({
      data: { personId, lastName: "Parent", firstName: "Dominique", phone1: PHONE, ...PARENT },
    });
    await db.document.create({
      data: {
        personId,
        kind: "PARENTAL_AUTH",
        copy: "UL",
        storageKey: `documents/auth-${personId}.pdf`,
        fileName: "autorisation.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1,
        sha256: "b".repeat(64),
      },
    });
    await db.dossierLink.create({
      data: { personId, tokenHash: personId, expiresAt: MARK, usedAt: MARK },
    });
    await db.candidacy.create({ data: { personId, stage: "DONE", closedAt: MARK } });
    return { personId, filed };
  }

  it.each([
    [
      "an adult",
      ADULT,
      {
        ...NO_ADDRESS,
        ...NO_BIRTH,
        addressErasedAt: now,
        birthErasedAt: now,
        contactsErasedAt: now,
        erasureDueAt: null,
      },
      { address: true, birth: true },
    ],
    ["a minor", MINOR, { ...NO_ADDRESS, addressErasedAt: now }, { address: true }],
  ] as const)("%s: every other field of every row stays equal", async (_who, birth, page, keys) => {
    const other = await fullPerson(birth);
    const { personId, filed } = await fullPerson(birth);
    const before = await rowsOf(personId);
    const beforeOther = await rowsOf(other.personId);
    expect(Object.values(before).every((rows) => !Array.isArray(rows) || rows.length > 0)).toBe(
      true,
    );

    expect(await erase(personId, filed)).toMatchObject({ status: "DONE" });

    const after = await rowsOf(personId);
    expect(after).toEqual({
      ...before,
      page: { ...before.page, ...page, updatedAt: after.page.updatedAt },
      dossiers: before.dossiers.map((d) => ({ ...d, data: without(keys, answers(birth)) })),
      contacts: birth === ADULT ? [] : before.contacts,
    });
    expect(await rowsOf(other.personId)).toEqual(beforeOther);
  });
});

describe("eraseIfReady: a minor", () => {
  it("loses her address, keeps date and place in both copies, and the mark", async () => {
    const { personId, nivol } = await volunteer({ birth: MINOR });
    const { filed, submission } = await filedDossier(personId, nivol, answers(MINOR));
    expect(await erase(personId, filed)).toEqual({
      status: "DONE",
      address: true,
      birth: false,
      contacts: false,
      keepUntil: day("2028-05-04"),
    });
    expect(await page(personId)).toMatchObject({
      ...NO_ADDRESS,
      ...PLACE,
      birthDate: day(MINOR),
      addressErasedAt: now,
      birthErasedAt: null,
      erasureDueAt: MARK,
    });
    const after = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submission.id } });
    expect(after.data).toEqual(without({ address: true }, answers(MINOR)));
  });

  it("the day before 18 nothing more goes; on the day the birth goes and the mark with it", async () => {
    const { personId, nivol } = await volunteer({ birth: MINOR });
    const { filed } = await filedDossier(personId, nivol, answers(MINOR));
    await erase(personId, filed);
    // 23:59 in Paris the day before, then midnight.
    const before = await erase(personId, filed, new Date("2028-05-03T21:59:00.000Z"));
    expect(before).toMatchObject({ address: false, birth: false });
    const midnight = new Date("2028-05-03T22:00:00.000Z");
    expect(await erase(personId, filed, midnight)).toMatchObject({ address: false, birth: true });
    expect(await page(personId)).toMatchObject({
      ...NO_BIRTH,
      addressErasedAt: now,
      birthErasedAt: midnight,
      erasureDueAt: null,
    });
    const [dossier] = await db.dossierSubmission.findMany({ where: { personId } });
    expect(dossier?.data).toEqual(without({ address: true, birth: true }));
  });

  it("one old dossier says minor, the page says adult: the birth stays everywhere", async () => {
    const { personId } = await volunteer({ birth: ADULT });
    // Even in a section the current shape cannot read.
    const data = { identity: { firstName: 12, birthDate: MINOR }, contact: { ...ADDRESS } };
    const row = await submit(personId, "VOID", data, { schemaVersion: 1 });
    expect(await erase(personId)).toMatchObject({ address: true, birth: false });
    expect(await page(personId)).toMatchObject({ ...PLACE, birthDate: day(ADULT) });
    const after = await db.dossierSubmission.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.data).toEqual({ identity: { firstName: 12, birthDate: MINOR }, contact: {} });
  });

  it("a date known only by a dossier is first copied to the page, masked in the audit", async () => {
    const { personId } = await volunteer({ birth: null });
    await submit(personId, "VOID", answers(MINOR));
    expect(await erase(personId)).toMatchObject({ address: true, birth: false });
    expect(await page(personId)).toMatchObject({ birthDate: day(MINOR), erasureDueAt: MARK });
    const [copied] = await db.auditLog.findMany({ where: { field: "birthDate" } });
    expect(copied).toMatchObject({ entity: "PersonSensitive", newValue: "[sensible]" });
  });

  it("an erased birth means adult: the date goes when a kept birth says minor", async () => {
    const { personId } = await volunteer({ birth: MINOR, page: { birthErasedAt: MARK } });
    await erase(personId);
    expect(await page(personId)).toMatchObject({ birthDate: day(MINOR), birthErasedAt: null });
    // Said in the audit, without any value.
    expect(await db.auditLog.findMany({ where: { field: "birthErasedAt" } })).toMatchObject([
      { entity: "PersonSensitive", oldValue: "[sensible]", newValue: null },
    ]);
  });
});

describe("eraseIfReady: when nothing may happen", () => {
  /** Runs `eraseIfReady` and checks that not a byte changed. */
  async function nothing(personId: string, filed: FiledAttestation | null = null, at = now) {
    const before = await everything();
    const outcome = await erase(personId, filed, at);
    expect(await everything()).toEqual(before);
    return outcome;
  }

  it("setting absent: nothing", async () => {
    const { personId } = await volunteer();
    await db.setting.deleteMany();
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "OFF" });
  });

  it.each(["OFF", "on", "ON ", "", true, 1, ["ON"], { value: "ON" }])(
    "setting %j: nothing",
    async (value) => {
      const { personId } = await volunteer();
      await setting(value);
      expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "OFF" });
    },
  );

  it("no mark: nothing", async () => {
    const { personId } = await volunteer({ marked: false });
    await submit(personId, "VOID");
    expect(await nothing(personId)).toEqual({ status: "UNMARKED" });
  });

  it("no page, or nobody: nothing", async () => {
    const { id } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    expect(await nothing(id)).toEqual({ status: "UNMARKED" });
    expect(await nothing("unknown")).toEqual({ status: "UNMARKED" });
  });

  it("a second call writes nothing, for an adult and for a minor", async () => {
    const adult = await volunteer();
    await erase(adult.personId);
    expect(await nothing(adult.personId)).toEqual({ status: "UNMARKED" });
    const minor = await volunteer({ birth: MINOR });
    await erase(minor.personId);
    expect(await nothing(minor.personId)).toMatchObject({
      status: "DONE",
      address: false,
      birth: false,
    });
  });

  it("no NIVOL (integration undone): waits", async () => {
    const { personId } = await volunteer();
    await db.person.update({ where: { id: personId }, data: { nivol: null, status: "CANDIDATE" } });
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "NO_NIVOL" });
  });

  it("an open application: waits", async () => {
    const { personId } = await volunteer();
    await db.candidacy.create({ data: { personId, stage: "CONFIRMED" } });
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "OPEN_CANDIDACY" });
  });

  it.each(["SUBMITTED", "SIGNED"] as const)("a dossier %s: waits", async (status) => {
    const { personId } = await volunteer();
    await submit(personId, status);
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "DOSSIER_IN_PROGRESS" });
  });

  it.each([
    { identity: { birthDate: "04/05/2010" }, contact: { ...ADDRESS } },
    { identity: { birthDate: "0201-05-04" }, contact: { ...ADDRESS } },
    { identity: "2010-05-04" },
    { contact: ["12 allée des Essais"] },
    "texte",
  ])("something unreadable in an old dossier: waits, even the address stays (%#)", async (data) => {
    const { personId } = await volunteer();
    await submit(personId, "VOID", data);
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "UNREADABLE" });
  });

  it("a year of birth nobody can have on the page: waits", async () => {
    const { personId } = await volunteer({ birth: "1020-05-04" });
    expect(await nothing(personId)).toEqual({ status: "WAITING", reason: "UNREADABLE" });
  });

  /** A complete draft whose link expired: nothing shows that it is being sent. */
  async function expiredDraft() {
    const { personId } = await volunteer();
    const data = {
      ...answers(),
      emergency: { ...answers().emergency, firstName: "P", relationship: "Père", phone1: PHONE },
      contact: {
        ...ADDRESS,
        country: "France",
        postalCode: "78000",
        phone: PHONE,
        email: "l@e.fr",
      },
    };
    const { id } = await submit(personId, "DRAFT", data);
    const send = (tx: DbOrTx) => submitDraft(tx, { submissionId: id, now, structure: "UL" });
    return { personId, id, send };
  }
  const attach = (submissionId: string) =>
    db.dossierAttachment.create({
      data: {
        submissionId,
        kind: "ADHESION",
        storageKey: `dossiers/${submissionId}.pdf`,
        fileName: "a.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1,
        sha256: "a".repeat(64),
      },
    });
  const IN_PROGRESS = { status: "WAITING", reason: "DOSSIER_IN_PROGRESS" };

  it.each([false, true])(
    "a draft being sent by another transaction: waits, no deadlock (attachment: %s)",
    async (attached) => {
      const { personId, id, send } = await expiredDraft();
      if (attached) await attach(id);
      let outcome: Promise<unknown> | undefined;
      await db.$transaction(async (tx) => {
        // The dossier is held first, as `submitDraft` does before it adds the documents.
        await tx.$queryRaw`SELECT id FROM dossier_submissions WHERE id = ${id} FOR UPDATE`;
        outcome = erase(personId);
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await send(tx)).toMatchObject({ ok: true });
      });
      expect(await outcome).toEqual(IN_PROGRESS);
      expect(await page(personId)).toMatchObject({ ...ADDRESS, erasureDueAt: MARK });
    },
  );

  const typed = answers() as DossierDraft;
  /** Starts `write` while an erasure holds her rows, and lets it end after the erasure. */
  async function duringErasure<T>(personId: string, write: () => Promise<T>) {
    let writing: Promise<PromiseSettledResult<T>[]> | undefined;
    await db.$transaction(async (tx) => {
      const outcome = await withAudit(tx, ACTOR, (t, audit) =>
        eraseIfReady(t, audit, personId, null, now),
      );
      expect(outcome).toMatchObject({ status: "DONE", address: true, birth: true });
      writing = Promise.allSettled([write()]);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    return (await writing)?.[0];
  }

  it("an autosave that ends after the erasure writes nothing back", async () => {
    const { personId, id } = await expiredDraft();
    const result = await duringErasure(personId, () => saveDraft(db, id, typed));
    expect(result).toMatchObject({
      status: "rejected",
      reason: { code: "DOSSIER_SESSION_EXPIRED" },
    });
    const { data } = await db.dossierSubmission.findUniqueOrThrow({ where: { id } });
    for (const value of VALUES) expect(JSON.stringify(data).includes(value)).toBe(false);
  });

  it.each([false, true])(
    "a sending that ends after the erasure writes nothing back (attachment: %s)",
    async (attached) => {
      const { personId, id, send } = await expiredDraft();
      if (attached) await attach(id);
      const result = await duringErasure(personId, () => send(db));
      expect(result).toMatchObject({ status: "fulfilled", value: { ok: false } });
      const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe("DRAFT");
      expect(row.data).not.toHaveProperty("identity.birthDate");
      expect(row.data).not.toHaveProperty("contact.street");
    },
  );

  it("an autosave that holds the draft first: the erasure waits, no deadlock", async () => {
    const { personId, id } = await expiredDraft();
    await db.dossierLink.create({
      data: { personId, tokenHash: "h", expiresAt: new Date(Date.now() + 86_400_000) },
    });
    let outcome: unknown;
    await db.$transaction(async (tx) => {
      await saveDraft(tx, id, typed);
      outcome = await erase(personId);
    });
    expect(outcome).toEqual(IN_PROGRESS);
  });

  it("OFF: an autosave without a working link is kept, as before", async () => {
    const { id } = await expiredDraft();
    await setting("OFF");
    await saveDraft(db, id, typed);
    expect((await db.dossierSubmission.findUniqueOrThrow({ where: { id } })).data).toEqual(
      answers(),
    );
  });

  it("a draft sent between the first look and the lock: the status is read again", async () => {
    const { personId, send } = await expiredDraft();
    let sent = false;
    const outcome = await withAudit(db, ACTOR, (tx, audit) => {
      // `dossierInProgress` counts the links last: the candidate sends right after it.
      const links = new Proxy(tx.dossierLink, {
        get: (target, key) =>
          key === "count"
            ? async () => {
                sent = (await send(db)).ok;
                return 0;
              }
            : (Reflect.get(target, key) as unknown),
      });
      const spied = new Proxy(tx, {
        get: (target, key) =>
          key === "dossierLink" ? links : (Reflect.get(target, key) as unknown),
      });
      return eraseIfReady(spied, audit, personId, null, now);
    });
    expect(sent).toBe(true);
    expect(outcome).toEqual(IN_PROGRESS);
    expect(await page(personId)).toMatchObject({ ...ADDRESS, erasureDueAt: MARK });
  });

  it("never waits for a dossier being countersigned: it leaves at once", async () => {
    const { personId } = await volunteer();
    const { id } = await submit(personId, "SIGNED");
    let outcome: unknown;
    // The countersignature holds the dossier, then adds documents to the person.
    await db.$transaction(async (tx) => {
      await tx.dossierSubmission.update({ where: { id }, data: { status: "COMPLETE" } });
      outcome = await erase(personId);
    });
    expect(outcome).toEqual({ status: "WAITING", reason: "DOSSIER_IN_PROGRESS" });
  });

  it("set to OFF while an erasure runs: the change waits for its end, the next one stops", async () => {
    const { personId } = await volunteer();
    const next = await volunteer();
    const order: string[] = [];
    let off: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await withAudit(tx, ACTOR, (t, audit) => eraseIfReady(t, audit, personId, null, now));
      off = setting("OFF").then(() => void order.push("off"));
      await new Promise((resolve) => setTimeout(resolve, 200));
      order.push("erased");
    });
    await off;
    expect(order).toEqual(["erased", "off"]);
    expect(await nothing(next.personId)).toEqual({ status: "WAITING", reason: "OFF" });
  });

  it("a draft waits while a link works, not once it is expired, used or revoked", async () => {
    const { personId } = await volunteer();
    await submit(personId, "DRAFT");
    const link = await db.dossierLink.create({
      data: { personId, tokenHash: "h", expiresAt: new Date(now.getTime() + 1000) },
    });
    const waiting = { status: "WAITING", reason: "DOSSIER_IN_PROGRESS" };
    expect(await nothing(personId)).toEqual(waiting);
    const change = (data: Prisma.DossierLinkUncheckedUpdateInput) =>
      db.dossierLink.update({ where: { id: link.id }, data });
    const tryIt = () =>
      db
        .$transaction(async (tx) => {
          const outcome = await withAudit(tx, ACTOR, (t, audit) =>
            eraseIfReady(t, audit, personId, null, now),
          );
          throw Object.assign(new Error("undo"), { outcome });
        })
        .catch((e: unknown) => (e as { outcome?: unknown }).outcome);
    await change({ expiresAt: now });
    expect(await tryIt()).toMatchObject({ status: "DONE" });
    await change({ expiresAt: new Date(now.getTime() + 1000), usedAt: MARK });
    expect(await tryIt()).toMatchObject({ status: "DONE" });
    await change({ usedAt: null, revokedAt: MARK });
    expect(await tryIt()).toMatchObject({ status: "DONE" });
  });
});

describe("the attestation, read back", () => {
  it("gives the document and its hash once the file is read back", async () => {
    const { personId, nivol } = await volunteer();
    const { storage, filed } = await filedDossier(personId, nivol);
    expect(await attestationFiled(db, storage, personId)).toEqual(filed);
  });

  it("null: file missing, file changed, storage down, no NIVOL, no dossier", async () => {
    const { personId, nivol } = await volunteer();
    const { storage, document } = await filedDossier(personId, nivol);
    const broken = { ...storage, get: () => Promise.reject(new Error("down")) };
    expect(await attestationFiled(db, broken, personId)).toBeNull();
    await storage.put(document.storageKey, Buffer.from("other"), "application/pdf");
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    await storage.delete(document.storageKey);
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    await db.person.update({ where: { id: personId }, data: { nivol: null, status: "CANDIDATE" } });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    expect(await attestationFiled(db, storage, (await volunteer()).personId)).toBeNull();
  });

  it("null: archived, other copy, another NIVOL, or a certificate made before the NIVOL", async () => {
    const { personId, nivol } = await volunteer();
    const { storage, document, filed } = await filedDossier(personId, nivol);
    const change = (data: Prisma.DocumentUncheckedUpdateInput) =>
      db.document.update({ where: { id: document.id }, data });
    await change({ archivedAt: now });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    await change({ archivedAt: null, copy: "VOLUNTEER" });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    await change({ copy: "UL", fileMissing: true });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    await change({ fileMissing: false });
    expect(await attestationFiled(db, storage, personId)).toEqual(filed);
    await db.person.update({ where: { id: personId }, data: { nivol: testNivol() } });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
  });

  it("a complete dossier waits without it, with another one, or when it changed since", async () => {
    const { personId, nivol } = await volunteer();
    const { filed, document } = await filedDossier(personId, nivol);
    const waiting = { status: "WAITING", reason: "ATTESTATION" };
    const before = await everything();
    expect(await erase(personId, null)).toEqual(waiting);
    expect(await erase(personId, { ...filed, sha256: "0".repeat(64) })).toEqual(waiting);
    expect(await erase(personId, { ...filed, documentId: "other" })).toEqual(waiting);
    // Archived after it was read back: checked again under the locks.
    await db.document.update({ where: { id: document.id }, data: { archivedAt: now } });
    expect(await erase(personId, filed)).toEqual(waiting);
    expect(await everything()).toEqual(before);
    await db.document.update({ where: { id: document.id }, data: { archivedAt: null } });
    expect(await erase(personId, filed)).toMatchObject({ status: "DONE" });
  });

  it("the latest complete dossier counts: an older attestation does not file the new one", async () => {
    const { personId, nivol } = await volunteer();
    const { filed, storage } = await filedDossier(personId, nivol);
    await submit(personId, "COMPLETE", answers(), { completedAt: now });
    expect(await attestationFiled(db, storage, personId)).toBeNull();
    expect(await erase(personId, filed)).toEqual({ status: "WAITING", reason: "ATTESTATION" });
  });
});

describe("the audit holds no value", () => {
  it("one row says what was erased; no value in the journals", async () => {
    const { personId } = await volunteer({ marked: false });
    await submit(personId, "VOID");
    await withAudit(db, ACTOR, async (tx, audit) => {
      await markForErasure(tx, audit, personId, now);
      await eraseIfReady(tx, audit, personId, null, now);
    });
    const rows = await db.auditLog.findMany({ where: { entity: "SensitiveErasure" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityId: personId,
      action: "UPDATE",
      newValue: ["adresse", "naissance", "personnes à prévenir"],
      oldValue: null,
    });
    await withAudit(db, ACTOR, (tx, audit) =>
      enterAgain(tx, audit, personId, { ...ADDRESS, ...PLACE, birthDate: day(ADULT) }),
    );
    const minor = await volunteer({ birth: null });
    await submit(minor.personId, "VOID", answers(MINOR));
    await erase(minor.personId);
    const [minorRow] = await db.auditLog.findMany({
      where: { entity: "SensitiveErasure", entityId: minor.personId },
    });
    expect(minorRow?.newValue).toEqual(["adresse"]);
    const journal = JSON.stringify([await db.auditLog.findMany(), await db.accessLog.findMany()]);
    for (const value of [...VALUES, "2028-05-04"]) expect(journal).not.toContain(value);
  });

  it("a failure afterwards undoes everything", async () => {
    const { personId } = await volunteer();
    const before = await everything();
    await expect(
      withAudit(db, ACTOR, async (tx, audit) => {
        await eraseIfReady(tx, audit, personId, null, now);
        throw new Error("later step");
      }),
    ).rejects.toThrow("later step");
    expect(await everything()).toEqual(before);
  });
});

describe("the mark", () => {
  const mark = (personId: string, at = now) =>
    withAudit(db, ACTOR, (tx, audit) => markForErasure(tx, audit, personId, at));

  it("is set once: the first date stays, nothing else changes", async () => {
    const { personId } = await volunteer({ marked: false });
    const before = await page(personId);
    await mark(personId);
    const marked = await page(personId);
    expect(marked).toEqual({ ...before, erasureDueAt: now, updatedAt: marked.updatedAt });
    const all = await everything();
    await mark(personId, birthday18);
    expect(await everything()).toEqual(all);
  });

  it("creates the page of somebody whose dossier alone holds something", async () => {
    const { id } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await submit(id, "VOID");
    await mark(id);
    expect(await page(id)).toMatchObject({ erasureDueAt: now, parentalAuthorization: false });
    expect(await erase(id)).toMatchObject({ address: true, birth: true });
  });

  it("is never set while the setting is absent, OFF or invalid", async () => {
    const { personId } = await volunteer({ marked: false });
    const before = await everything();
    for (const value of ["OFF", "on", true]) {
      await setting(value);
      await mark(personId);
    }
    await db.setting.deleteMany();
    await mark(personId);
    expect(await everything()).toEqual(before);
  });

  it("is removed when the integration is undone, whatever the setting", async () => {
    const { personId } = await volunteer();
    await setting("OFF");
    const unmark = () => withAudit(db, ACTOR, (tx, audit) => unmarkErasure(tx, audit, personId));
    await unmark();
    expect(await page(personId)).toMatchObject({ ...ADDRESS, erasureDueAt: null });
    const all = await everything();
    await unmark();
    expect(await everything()).toEqual(all);
  });
});

describe("eraseDossierAnswers", () => {
  it("removes only what is asked and counts the dossiers changed", async () => {
    const { personId } = await volunteer();
    await submit(personId, "VOID");
    await submit(personId, "VOID", { identity: { firstName: "Lina" }, contact: { phone: "06" } });
    const run = (what: Parameters<typeof eraseDossierAnswers>[2]) =>
      db.$transaction((tx) => eraseDossierAnswers(tx, personId, what));
    const data = async () =>
      (await db.dossierSubmission.findFirstOrThrow({ where: { personId }, orderBy: { id: "asc" } }))
        .data;
    expect(await run({ address: false, birth: false })).toBe(0);
    expect(await run({ address: false, birth: true })).toBe(1);
    expect(await run({ address: true, birth: true })).toBe(1);
    expect(await run({ address: true, birth: true })).toBe(0);
    expect(await run({ contacts: true })).toBe(1);
    expect(await run({ address: true, birth: true, contacts: true })).toBe(0);
    expect(await data()).toBeDefined();
    const kept = await db.dossierSubmission.findMany({ where: { personId } });
    expect(kept.map((r) => r.data)).toEqual(
      expect.arrayContaining([
        without({ address: true, birth: true }),
        { identity: { firstName: "Lina" }, contact: { phone: "06" } },
      ]),
    );
  });
});

describe("enterAgain", () => {
  const typed = {
    street: "3 place du Retour",
    addressComplement: null,
    postalCode: "78000",
    city: "Versailles",
    country: "France",
    birthDate: day(ADULT),
    birthCity: "Lyon",
    birthDepartment: null,
    birthCountry: "France",
  };
  const again = (personId: string) =>
    withAudit(db, ACTOR, (tx, audit) => enterAgain(tx, audit, personId, typed));

  it("writes the page and the latest complete dossier, and removes both dates", async () => {
    const { personId, nivol } = await volunteer();
    const { filed, submission } = await filedDossier(personId, nivol);
    const older = await submit(personId, "COMPLETE", answers(), {
      completedAt: new Date(MARK.getTime() - 86_400_000),
    });
    await erase(personId, filed);
    await again(personId);

    expect(await page(personId)).toMatchObject({
      ...typed,
      addressErasedAt: null,
      birthErasedAt: null,
      b3CheckedAt: day("2026-02-03"),
    });
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submission.id } });
    const base = without({ address: true, birth: true });
    // An empty field is an absent key, as in a dossier just sent.
    expect(row).toEqual({
      ...submission,
      data: {
        ...base,
        contact: {
          ...base.contact,
          street: "3 place du Retour",
          postalCode: "78000",
          city: "Versailles",
          country: "France",
        },
        identity: {
          ...base.identity,
          birthDate: ADULT,
          birthCity: "Lyon",
          birthCountry: "France",
        },
      },
    });
    const old = await db.dossierSubmission.findUniqueOrThrow({ where: { id: older.id } });
    expect(old.data).toEqual(base);
  });

  it("typed again, marked again: erased again", async () => {
    const { personId, nivol } = await volunteer();
    const { filed } = await filedDossier(personId, nivol);
    await erase(personId, filed);
    await again(personId);
    const later = new Date("2027-01-05T10:00:00.000Z");
    await withAudit(db, ACTOR, (tx, audit) => markForErasure(tx, audit, personId, later));
    expect(await erase(personId, filed, later)).toMatchObject({ address: true, birth: true });
    expect(await page(personId)).toMatchObject({
      ...NO_ADDRESS,
      ...NO_BIRTH,
      birthErasedAt: later,
    });
  });

  it.each([
    { identity: null, contact: null, structure: "UL" },
    { identity: "texte", contact: "texte", structure: "UL" },
    { identity: ["a"], contact: ["b"], structure: "UL" },
    { structure: "UL" },
  ])("a section that is not an object is written whole (%#)", async (data) => {
    const { personId } = await volunteer();
    const { id } = await submit(personId, "COMPLETE", data);
    await again(personId);
    expect((await db.dossierSubmission.findUniqueOrThrow({ where: { id } })).data).toEqual({
      structure: "UL",
      contact: {
        street: "3 place du Retour",
        postalCode: "78000",
        city: "Versailles",
        country: "France",
      },
      identity: { birthDate: ADULT, birthCity: "Lyon", birthCountry: "France" },
    });
  });

  it("works without a page nor a dossier", async () => {
    const { id } = await makePerson(db);
    await again(id);
    expect(await page(id)).toMatchObject(typed);
  });
});
