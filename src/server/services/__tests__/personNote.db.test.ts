import { beforeEach, expect, it, vi } from "vitest";
import { saveNoteAction } from "@/app/(app)/benevoles/[ref]/journalActions";
import { SENSITIVE_MASK } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import type * as DbModule from "@/server/db";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { personHeader } from "@/server/services/personProfile";
import { saveNote } from "@/server/services/personNote";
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
let alix: Actor;
let basile: Actor;
let personId: string;

async function account(name: string): Promise<Actor> {
  const user = await makeUser(db, { name });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("no actor");
  return loaded;
}
const stored = () => db.person.findUniqueOrThrow({ where: { id: personId } });
async function header() {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new Error("no facts");
  return personHeader(db, alix, personId, facts);
}

beforeEach(async () => {
  await resetDatabase(db);
  // Active accounts without any function: the rights every account has.
  alix = await account("Alix Fictive");
  basile = await account("Basile Fictif");
  signedIn.userId = alix.userId;
  personId = (await makePerson(db, { status: "ACTIVE", nivol: testNivol(), notes: null })).id;
});

it("any active account writes the note, line breaks kept; the page says who and when", async () => {
  expect((await header()).noteChange).toBeNull();
  const sent = { personId, note: "  Une ligne\r\nDeux\u0007  ", seen: null };
  expect(await saveNoteAction(sent)).toEqual({
    ok: true,
    data: { status: "saved", note: "Une ligne\nDeux" },
  });
  const { person, noteChange } = await header();
  expect(person.notes).toBe("Une ligne\nDeux");
  expect(noteChange?.by).toBe("Alix Fictive");
  expect(Date.now() - (noteChange?.at.getTime() ?? 0)).toBeLessThan(60_000);
});

it("emptied, or left with invisible characters only, it is removed", async () => {
  await db.person.update({ where: { id: personId }, data: { notes: "À retirer" } });
  await saveNoteAction({ personId, note: " \u200B\n ", seen: "À retirer" });
  expect((await stored()).notes).toBeNull();
});

it("500 characters at most, said with the number written", async () => {
  expect(await saveNoteAction({ personId, note: "x".repeat(500), seen: null })).toMatchObject({
    ok: true,
  });
  expect(
    await saveNoteAction({ personId, note: "x".repeat(501), seen: "x".repeat(500) }),
  ).toMatchObject({
    ok: false,
    fieldErrors: { note: ["500 caractères au plus. Il y en a 501."] },
  });
});

it("a longer imported note is shown whole, and can be shortened", async () => {
  const long = "Note importée. ".repeat(100);
  await db.person.update({ where: { id: personId }, data: { notes: long } });
  expect((await header()).person.notes).toBe(long);
  expect(await saveNoteAction({ personId, note: "Courte", seen: long })).toMatchObject({
    data: { status: "saved" },
  });
});

it("the second of two people is told, and nothing is overwritten", async () => {
  await saveNote(db, basile, { personId, note: "Note de Basile", seen: null });
  expect(await saveNote(db, alix, { personId, note: "Note d'Alix", seen: null })).toEqual({
    status: "changed",
    note: "Note de Basile",
    by: "Basile Fictif",
  });
  expect((await stored()).notes).toBe("Note de Basile");
  // Knowing it, she replaces it.
  await saveNote(db, alix, { personId, note: "Note d'Alix", seen: "Note de Basile" });
  expect((await stored()).notes).toBe("Note d'Alix");
});

it("at the same instant, one of the two is told", async () => {
  const answers = await Promise.all([
    saveNote(db, alix, { personId, note: "Note d'Alix", seen: null }),
    saveNote(db, basile, { personId, note: "Note de Basile", seen: null }),
  ]);
  expect(answers.map((a) => a.status).sort()).toEqual(["changed", "saved"]);
});

it("the same text changes neither the author nor the audit log", async () => {
  await saveNote(db, basile, { personId, note: "La même", seen: null });
  const lines = await db.auditLog.count();
  expect(await saveNote(db, alix, { personId, note: "La même", seen: null })).toEqual({
    status: "saved",
    note: "La même",
  });
  expect((await header()).noteChange?.by).toBe("Basile Fictif");
  expect(await db.auditLog.count()).toBe(lines);
});

it("the text never reaches the audit log", async () => {
  await saveNote(db, alix, { personId, note: "Texte secret fictif", seen: null });
  const lines = await db.auditLog.findMany({ where: { entity: "Person", entityId: personId } });
  expect(lines).toMatchObject([
    { action: "UPDATE", field: "notes", oldValue: null, newValue: SENSITIVE_MASK },
  ]);
  expect(JSON.stringify(lines)).not.toContain("secret");
});

it("an unknown person is refused", async () => {
  expect(await saveNoteAction({ personId: "inconnue", note: "Texte", seen: null })).toMatchObject({
    ok: false,
    error: "Personne introuvable.",
  });
});
