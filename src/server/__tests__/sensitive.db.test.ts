import { beforeEach, describe, expect, it, vi } from "vitest";
import { revealEmergencyContactsAction } from "@/app/(app)/benevoles/[ref]/actions";
import type { Profile } from "@/generated/prisma/enums";
import { loadActor } from "@/server/auth/loadActor";
import type * as DbModule from "@/server/db";
import { ALL_PROFILES } from "@/server/policy/matrix";
import { readDocument, readEmergencyContacts, readPersonSensitive } from "@/server/sensitive";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

// The action runs for real, only the session cookie and the page cache are replaced.
const signedIn = vi.hoisted(() => ({ userId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/auth/actor", () => ({
  getActor: () => loadActor(getTestDb(), signedIn.userId),
}));

const db = getTestDb();
const actor = (...profiles: Profile[]) => ({
  userId: "user_x",
  name: "Test",
  email: "t@binivol.test",
  profiles: new Set(profiles),
});

async function personWithSensitiveData() {
  const person = await makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    entryDate: new Date("2026-09-01"),
  });
  await db.personSensitive.create({
    data: { personId: person.id, birthDate: new Date("2001-02-03"), city: "Versailles" },
  });
  await db.emergencyContact.create({
    data: { personId: person.id, lastName: "Contact", phone1: "06 39 98 00 00" },
  });
  const doc = await db.document.create({
    data: {
      personId: person.id,
      kind: "DOSSIER",
      storageKey: `seed/${person.id}`,
      fileName: "f.pdf",
      mimeType: "application/pdf",
      sizeBytes: 0,
      sha256: "a".repeat(64),
      fileMissing: true,
    },
  });
  return { person, doc };
}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("readPersonSensitive", () => {
  it("returns the data and writes a SENSITIVE_VIEW access log in the same transaction", async () => {
    const { person } = await personWithSensitiveData();
    const view = await readPersonSensitive(db, actor("TOPAZE"), person.id, "fiche:/benevoles/x");
    expect(view.city).toBe("Versailles");
    expect(view.emergencyContacts).toHaveLength(1);
    expect(await db.accessLog.findMany()).toEqual([
      expect.objectContaining({
        userId: "user_x",
        personId: person.id,
        scope: "SENSITIVE_VIEW",
        context: "fiche:/benevoles/x",
      }),
    ]);
  });

  it("writes nothing when the transaction fails", async () => {
    const { person } = await personWithSensitiveData();
    await expect(
      db.$transaction(async (tx) => {
        await readPersonSensitive(tx, actor("TOPAZE"), person.id, "test");
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await db.accessLog.count()).toBe(0);
  });

  it("opens to every active account, even without a function, one access log per read", async () => {
    const { person } = await personWithSensitiveData();
    const accounts = [actor(), ...ALL_PROFILES.map((p) => actor(p))];
    for (const [i, account] of accounts.entries()) {
      const view = await readPersonSensitive(db, account, person.id, "test");
      expect(view.city).toBe("Versailles");
      expect(await db.accessLog.count({ where: { personId: person.id } })).toBe(i + 1);
    }
  });

  it("LASER reads a candidate and the day of her B3, never an outcome, one access log per read", async () => {
    const person = await makePerson(db, { status: "CANDIDATE" });
    await db.personSensitive.create({
      data: { personId: person.id, b3Status: "FLAGGED", b3CheckedAt: new Date("2026-10-01") },
    });
    for (let read = 1; read <= 2; read += 1) {
      const view = await readPersonSensitive(db, actor("LASER"), person.id, "fiche");
      expect(view.b3CheckedAt).toEqual(new Date("2026-10-01"));
      expect(view).not.toHaveProperty("b3Status");
      expect(JSON.stringify(view)).not.toContain("FLAGGED");
      expect(await db.accessLog.count({ where: { personId: person.id } })).toBe(read);
    }
  });

  it("refuses an unknown person, without writing any access log", async () => {
    await expect(readPersonSensitive(db, actor("TOPAZE"), "absent", "test")).rejects.toThrow(
      "Personne introuvable.",
    );
    expect(await db.accessLog.count()).toBe(0);
  });
});

describe("readEmergencyContacts", () => {
  it("reads the contacts alone, in their order, and writes one SENSITIVE_VIEW line", async () => {
    const { person } = await personWithSensitiveData();
    await db.emergencyContact.create({
      data: {
        personId: person.id,
        position: 2,
        firstName: "Paul",
        lastName: "Second",
        relationship: "frère",
        phone2: "06 39 98 00 01",
        email: "paul@exemple.test",
        street: "1 rue des Exemples",
      },
    });
    const contacts = await readEmergencyContacts(db, actor(), person.id, "personne à prévenir");
    expect(contacts.map((c) => c.lastName)).toEqual(["Contact", "Second"]);
    // What the block shows, nothing more: no address.
    expect(contacts[1]).toEqual({
      id: expect.any(String) as string,
      civility: null,
      firstName: "Paul",
      lastName: "Second",
      relationship: "frère",
      phone1: null,
      phone2: "06 39 98 00 01",
      email: "paul@exemple.test",
    });
    expect(await db.accessLog.findMany()).toEqual([
      expect.objectContaining({
        userId: "user_x",
        personId: person.id,
        scope: "SENSITIVE_VIEW",
        context: "personne à prévenir",
      }),
    ]);
  });

  it("is journaled even when nobody is noted, once per read", async () => {
    const person = await makePerson(db, { status: "CANDIDATE" });
    for (let read = 1; read <= 2; read += 1) {
      expect(await readEmergencyContacts(db, actor("LASER"), person.id, "test")).toEqual([]);
      expect(await db.accessLog.count({ where: { personId: person.id } })).toBe(read);
    }
  });

  it("refuses an unknown person, without writing any access log", async () => {
    await expect(readEmergencyContacts(db, actor("TOPAZE"), "absent", "test")).rejects.toThrow(
      "Personne introuvable.",
    );
    expect(await db.accessLog.count()).toBe(0);
  });

  it("refuses without a session and for a deactivated account, without any access log", async () => {
    const { person } = await personWithSensitiveData();
    const account = await makeUser(db);
    await db.user.update({ where: { id: account.id }, data: { active: false } });
    for (const userId of ["", account.id]) {
      signedIn.userId = userId;
      const result = await revealEmergencyContactsAction({ personId: person.id });
      expect(result).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
      expect(result).not.toHaveProperty("data");
    }
    expect(await db.accessLog.count()).toBe(0);
    // The same account, active: it is its state that was refused.
    await db.user.update({ where: { id: account.id }, data: { active: true } });
    expect(await revealEmergencyContactsAction({ personId: person.id })).toMatchObject({
      ok: true,
      data: [{ lastName: "Contact" }],
    });
    expect(await db.accessLog.count()).toBe(1);
  });
});

describe("readDocument", () => {
  it("journals DOCUMENT_VIEW for every account, archived document included", async () => {
    const { doc, person } = await personWithSensitiveData();
    const view = { scope: "DOCUMENT_VIEW", personId: person.id };
    expect((await readDocument(db, actor("TOPAZE"), doc.id, "dossier")).fileName).toBe("f.pdf");
    expect((await readDocument(db, actor(), doc.id, "dossier")).fileName).toBe("f.pdf");
    await db.document.update({ where: { id: doc.id }, data: { archivedAt: new Date() } });
    expect((await readDocument(db, actor("FORMAT"), doc.id, "dossier")).fileName).toBe("f.pdf");
    expect(await db.accessLog.findMany({ select: { scope: true, personId: true } })).toEqual([
      view,
      view,
      view,
    ]);
  });
});
