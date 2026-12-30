import type { Prisma } from "@/generated/prisma/client";
import type { SubmissionStatus } from "@/generated/prisma/enums";
import type { Db } from "@/server/db";
import { sha256Hex } from "@/server/documentFile";
import type { StorageService } from "@/server/storage";
import { makePerson, testNivol } from "./factories";

/**
 * People already integrated, with an address, a birth and somebody to notify to
 * erase (ADR-084, ADR-093). Fictional data only.
 */

export const ADULT = "1990-05-04";
export const LONG_AGO = new Date("2026-01-01T10:00:00.000Z");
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
/** The person to notify, on the page and in the dossiers. */
export const CONTACT = {
  lastName: "Prochefictif",
  firstName: "Dominique",
  relationship: "Parenté fictive",
  phone1: "+33639985678",
};
export const FIRST_NAME = "Lina";
export const LAST_NAME = "Fictif-Essai";

/** What must never be read in an output, a log or an audit entry. */
export const SECRETS = [
  ...Object.values(ADDRESS),
  ...Object.values(PLACE),
  ...Object.values(CONTACT),
  FIRST_NAME,
  LAST_NAME,
  "1990",
];

export const dossierAnswers = (birthDate: string | null = ADULT) => ({
  identity: { lastName: LAST_NAME, ...(birthDate ? { birthDate } : {}), ...PLACE },
  contact: { ...ADDRESS, phone: "+33639981234" },
  emergency: { ...CONTACT, address: "9 rue du Prochefictif" },
});

export async function setErasure(db: Db, value: Prisma.InputJsonValue): Promise<void> {
  await db.setting.upsert({
    where: { key: "SENSITIVE_ERASURE" },
    create: { key: "SENSITIVE_ERASURE", value },
    update: { value },
  });
}

/** A volunteer with a NIVOL and a full page, not marked unless asked. */
export async function volunteer(
  db: Db,
  options: {
    birth?: string | null;
    mark?: Date;
    nivol?: string | null;
    /** False: nobody to notify on her page. */
    contact?: boolean;
    person?: Partial<Prisma.PersonUncheckedCreateInput>;
  } = {},
): Promise<string> {
  const { birth = ADULT, mark, nivol = testNivol(), contact = true, person } = options;
  const { id } = await makePerson(db, {
    status: "ACTIVE",
    firstName: FIRST_NAME,
    lastName: LAST_NAME,
    nivol,
    ...person,
  });
  await db.personSensitive.create({
    data: {
      personId: id,
      ...ADDRESS,
      ...PLACE,
      birthDate: birth ? new Date(`${birth}T00:00:00.000Z`) : null,
      parentalAuthorization: true,
      erasureDueAt: mark ?? null,
    },
  });
  if (contact) await addContact(db, id);
  return id;
}

export const addContact = (db: Db, personId: string) =>
  db.emergencyContact.create({ data: { personId, ...CONTACT } });

export const addDossier = (
  db: Db,
  personId: string,
  status: SubmissionStatus,
  data: Prisma.InputJsonValue = dossierAnswers(),
) =>
  db.dossierSubmission.create({
    data: {
      personId,
      status,
      data,
      schemaVersion: 4,
      ...(status === "COMPLETE" ? { completedAt: LONG_AGO, submittedAt: LONG_AGO } : {}),
    },
  });

/** A complete dossier, whose attestation was made with the NIVOL and is in the storage. */
export async function filedDossier(
  db: Db,
  storage: StorageService,
  personId: string,
  data: Prisma.InputJsonValue = dossierAnswers(),
): Promise<{ submissionId: string; storageKey: string }> {
  const { nivol } = await db.person.findUniqueOrThrow({ where: { id: personId } });
  const { id: submissionId } = await addDossier(db, personId, "COMPLETE", data);
  const bytes = Buffer.from(`%PDF attestation fictive ${submissionId}`);
  const storageKey = `documents/${submissionId}.pdf`;
  await storage.put(storageKey, bytes, "application/pdf");
  const sha256 = sha256Hex(bytes);
  await db.document.create({
    data: {
      personId,
      submissionId,
      kind: "APTITUDE",
      copy: "UL",
      storageKey,
      fileName: "attestation.pdf",
      mimeType: "application/pdf",
      sizeBytes: bytes.length,
      sha256,
    },
  });
  await db.signature.create({
    data: {
      submissionId,
      signerRole: "VOLUNTEER",
      signerName: LAST_NAME,
      typedName: LAST_NAME,
      method: "DOSSIER_LINK",
      signedAt: LONG_AGO,
      documentHashes: { [`attestation.pdf (NIVOL ${nivol ?? ""})`]: sha256 },
    },
  });
  return { submissionId, storageKey };
}

/** Every row of the pages, the dossiers and the audit, as text: byte for byte. */
export async function sensitiveRows(db: Db): Promise<string[]> {
  const rows = await db.$queryRaw<{ row: string }[]>`
    SELECT t::text AS row FROM person_sensitive t
    UNION ALL SELECT t::text FROM emergency_contacts t
    UNION ALL SELECT t::text FROM dossier_submissions t
    UNION ALL SELECT t::text FROM import_runs t
    UNION ALL SELECT t::text FROM audit_logs t ORDER BY 1`;
  return rows.map((r) => r.row);
}

/** What a page still holds. */
export async function held(db: Db, personId: string) {
  const page = await db.personSensitive.findUniqueOrThrow({ where: { personId } });
  return {
    address: page.street !== null || page.city !== null,
    birth: page.birthDate !== null || page.birthCity !== null,
    contacts: (await db.emergencyContact.count({ where: { personId } })) > 0,
    marked: page.erasureDueAt !== null,
  };
}
export const FULL = { address: true, birth: true, contacts: true, marked: false };
export const ERASED = { address: false, birth: false, contacts: false, marked: false };

/**
 * The database refuses to change the page of this person, with an error that
 * quotes her address, as a real one could. Returns how to remove it.
 */
export async function breakPage(db: Db, personId: string): Promise<() => Promise<void>> {
  await db.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION test_break_page() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'refus de test % %', OLD.street, OLD.birth_date; END $$ LANGUAGE plpgsql`);
  await db.$executeRawUnsafe(`
    CREATE TRIGGER test_break_page BEFORE UPDATE ON person_sensitive FOR EACH ROW
    WHEN (OLD.person_id = '${personId}') EXECUTE FUNCTION test_break_page()`);
  return async () => {
    await db.$executeRawUnsafe("DROP TRIGGER test_break_page ON person_sensitive");
    await db.$executeRawUnsafe("DROP FUNCTION test_break_page()");
  };
}
