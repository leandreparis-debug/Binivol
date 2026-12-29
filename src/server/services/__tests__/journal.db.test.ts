import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCommentAction, archiveCommentAction } from "@/app/(app)/benevoles/[ref]/journalActions";
import { SENSITIVE_MASK } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import type * as DbModule from "@/server/db";
import type { Db } from "@/server/db";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import {
  addComment,
  archiveComment,
  commentPerson,
  personJournal,
} from "@/server/services/journal";
import { purgePeople } from "@/server/services/purge";
import type { StorageService } from "@/server/storage/types";
import { makeComment, makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

// The actions run for real, only the session cookie and the page cache are replaced.
const signedIn = vi.hoisted(() => ({ userId: "" }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/auth/actor", () => ({
  getActor: () => loadActor(getTestDb(), signedIn.userId),
}));

const db = getTestDb();
const BODY = "Disponible le week-end, préfère les postes courts (fictif).";
let actor: Actor;
let colleague: Actor;

async function account(name: string): Promise<Actor> {
  const user = await makeUser(db, { name });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("no actor");
  return loaded;
}
const volunteer = () => makePerson(db, { status: "ACTIVE", nivol: testNivol() });
async function read(personId: string, limit?: number) {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new Error("no facts");
  return personJournal(db, actor, personId, facts, limit);
}
const at = (day: string) => new Date(`${day}T10:00:00.000Z`);

beforeEach(async () => {
  await resetDatabase(db);
  revalidatePath.mockClear();
  // Active accounts without any function: the rights every account has.
  actor = await account("Alix Fictive");
  colleague = await account("Basile Fictif");
  signedIn.userId = actor.userId;
});

describe("rules of the table", () => {
  it("accepts 2 000 characters, refuses a blank text and 2 001 characters", async () => {
    const ids = { personId: (await volunteer()).id, authorId: actor.userId };
    await expect(makeComment(db, { ...ids, body: "x".repeat(2000) })).resolves.toBeTruthy();
    for (const body of ["", "   ", "x".repeat(2001)])
      await expect(makeComment(db, { ...ids, body })).rejects.toThrow(
        /person_comments_body_length/,
      );
  });

  it("wants the date and the author of a withdrawal together", async () => {
    const ids = { personId: (await volunteer()).id, authorId: actor.userId };
    for (const half of [{ archivedAt: new Date() }, { archivedById: actor.userId }])
      await expect(makeComment(db, { ...ids, ...half })).rejects.toThrow(
        /person_comments_archived_complete/,
      );
  });

  it("deletes the comments with the person, and keeps an author who wrote", async () => {
    const person = await volunteer();
    await makeComment(db, { personId: person.id, authorId: actor.userId });
    await expect(db.user.delete({ where: { id: actor.userId } })).rejects.toThrow();
    await db.person.delete({ where: { id: person.id } });
    expect(await db.personComment.count()).toBe(0);
  });
});

describe("personJournal", () => {
  it("gives the live comments, latest first, with their author and the total", async () => {
    const [person, other] = [await volunteer(), await volunteer()];
    const add = (body: string, day: string, data: object = {}) =>
      makeComment(db, {
        personId: person.id,
        authorId: actor.userId,
        body,
        createdAt: at(day),
        ...data,
      });
    const old = await add("Ancien", "2026-01-10");
    const latest = await add("Récent", "2026-03-10", { authorId: colleague.userId });
    await add("Retiré", "2026-02-10", { archivedAt: new Date(), archivedById: actor.userId });
    await add("Autre fiche", "2026-04-10", { personId: other.id });

    expect(await read(person.id)).toEqual({
      entries: [
        { id: latest.id, author: "Basile Fictif", at: at("2026-03-10"), body: "Récent" },
        { id: old.id, author: "Alix Fictive", at: at("2026-01-10"), body: "Ancien" },
      ],
      total: 2,
    });
    const first = await read(person.id, 1);
    expect(first.entries.map((e) => e.body)).toEqual(["Récent"]);
    expect(first.total).toBe(2);
  });

  it("gives 20 comments by default", async () => {
    const person = await volunteer();
    for (let i = 0; i < 21; i += 1)
      await makeComment(db, { personId: person.id, authorId: actor.userId });
    const journal = await read(person.id);
    expect(journal.entries).toHaveLength(20);
    expect(journal.total).toBe(21);
  });

  it("keeps the name of an author whose account is deactivated", async () => {
    const person = await volunteer();
    await addComment(db, colleague, { personId: person.id, body: BODY });
    await db.user.update({ where: { id: colleague.userId }, data: { active: false } });
    expect((await read(person.id)).entries.map((e) => e.author)).toEqual(["Basile Fictif"]);
  });
});

describe("addComment", () => {
  it("takes the author and the date from the server, whatever the client sends", async () => {
    const person = await volunteer();
    const before = Date.now();
    const result = await addCommentAction({
      personId: person.id,
      body: `  ${BODY}\r\nSuite\u0000 `,
      authorId: colleague.userId,
      createdAt: "2001-01-01T00:00:00.000Z",
      archivedAt: "2001-01-01T00:00:00.000Z",
    });
    if (!result.ok) throw new Error(result.error);
    const row = await db.personComment.findUniqueOrThrow({ where: { id: result.data.id } });
    expect(row).toMatchObject({
      personId: person.id,
      authorId: actor.userId,
      body: `${BODY}\nSuite`,
      archivedAt: null,
      archivedById: null,
    });
    expect(Math.abs(row.createdAt.getTime() - before)).toBeLessThan(60_000);
    expect(revalidatePath).toHaveBeenCalledWith("/benevoles/[ref]", "page");
  });

  it("refuses an empty text and more than 2 000 characters, in the service and in the form", async () => {
    const { id: personId } = await volunteer();
    for (const [body, message] of [
      ["", "Écris un commentaire."],
      [" \n ", "Écris un commentaire."],
      ["x".repeat(2001), "2 000 caractères au plus."],
    ] as const) {
      await expect(addComment(db, actor, { personId, body })).rejects.toThrow(message);
      const result = await addCommentAction({ personId, body });
      expect(!result.ok && result.fieldErrors?.body).toEqual([message]);
    }
    await addComment(db, actor, { personId, body: `  ${"x".repeat(2000)}  ` });
    expect(await db.personComment.count()).toBe(1);
  });

  it("accepts a candidate and an archived person", async () => {
    const candidate = await makePerson(db);
    const archived = await makePerson(db, { archivedAt: new Date() });
    for (const { id } of [candidate, archived]) {
      await addComment(db, actor, { personId: id, body: BODY });
      expect((await read(id)).total).toBe(1);
    }
  });

  it("says « Personne introuvable. » for an unknown person", async () => {
    await expect(addComment(db, actor, { personId: "inconnue", body: BODY })).rejects.toThrow(
      "Personne introuvable.",
    );
    expect(await addCommentAction({ personId: "inconnue", body: BODY })).toMatchObject({
      ok: false,
      error: "Personne introuvable.",
    });
  });
});

describe("archiveComment", () => {
  it("any responsible takes off the comment of another; twice writes one audit line", async () => {
    const person = await volunteer();
    const { id } = await addComment(db, colleague, { personId: person.id, body: BODY });
    expect(await archiveCommentAction({ commentId: id })).toEqual({ ok: true, data: null });
    const row = await db.personComment.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ body: BODY, archivedById: actor.userId });
    expect(row.archivedAt).not.toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith("/benevoles/[ref]", "page");

    await archiveComment(db, colleague, { commentId: id });
    expect(await db.personComment.findUniqueOrThrow({ where: { id } })).toEqual(row);
    const entries = await db.auditLog.findMany({ where: { entityId: id, action: "ARCHIVE" } });
    expect(entries.map((e) => [e.entity, e.actorId])).toEqual([["PersonComment", actor.userId]]);
    expect(await read(person.id)).toEqual({ entries: [], total: 0 });
  });

  it("finds the person of a comment, and refuses an unknown one", async () => {
    const person = await volunteer();
    const { id } = await addComment(db, actor, { personId: person.id, body: BODY });
    expect(await commentPerson(db, id)).toBe(person.id);
    expect(await commentPerson(db, "inconnu")).toBeNull();
    const message = "Commentaire introuvable. Recharge la page.";
    await expect(archiveComment(db, actor, { commentId: "inconnu" })).rejects.toThrow(message);
    expect(await archiveCommentAction({ commentId: "inconnu" })).toMatchObject({
      ok: false,
      error: message,
    });
  });
});

describe("a purge at the same moment", () => {
  async function blocked() {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
    return row?.n ?? 0;
  }
  const waitForOneBlocked = () =>
    vi.waitFor(
      async () => {
        expect(await blocked()).toBe(1);
      },
      { timeout: 4_000 },
    );

  /** Runs `write` while the person is being deleted by another transaction. */
  async function duringDeletion(personId: string, write: () => Promise<unknown>) {
    let outcome: Promise<unknown> | undefined;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR UPDATE`;
      outcome = write().then(
        () => "written",
        (error: unknown) => (error instanceof Error ? error.message : error),
      );
      await waitForOneBlocked();
      await tx.person.delete({ where: { id: personId } });
    });
    return outcome;
  }

  it("adding and taking off say « Personne introuvable. », without any audit line", async () => {
    const first = await volunteer();
    expect(
      await duringDeletion(first.id, () =>
        addComment(db, actor, { personId: first.id, body: BODY }),
      ),
    ).toBe("Personne introuvable.");
    const second = await volunteer();
    const comment = await makeComment(db, { personId: second.id, authorId: actor.userId });
    expect(
      await duringDeletion(second.id, () => archiveComment(db, actor, { commentId: comment.id })),
    ).toBe("Personne introuvable.");
    expect(await db.auditLog.count()).toBe(0);
  });

  const storage: StorageService = {
    driver: "memory",
    put: () => Promise.resolve(),
    get: () => Promise.reject(new Error("absent")),
    delete: () => Promise.resolve(),
  };

  it.each(["added", "taken off"])(
    "the purge waits for a comment being %s, then anonymises its entries too",
    async (change) => {
      const { id: personId } = await makePerson(db, {
        status: "LEFT",
        leftAt: at("2021-01-15"),
        purgeEligibleAt: at("2026-01-15"),
      });
      const existing = await makeComment(db, { personId, authorId: actor.userId });
      let commentId = existing.id;
      let purge: ReturnType<typeof purgePeople> | undefined;
      await db.$transaction(async (tx) => {
        // The real service, in a transaction that stays open after the write.
        const open = tx as unknown as Db;
        if (change === "added")
          commentId = (await addComment(open, actor, { personId, body: BODY })).id;
        else await archiveComment(open, actor, { commentId });
        purge = purgePeople(db, storage, actor, { personIds: [personId] }, at("2026-11-06"));
        await waitForOneBlocked();
      });
      expect(await purge).toEqual({ purged: 1, orphans: 0 });

      expect(await db.personComment.count()).toBe(0);
      const action = change === "added" ? "CREATE" : "ARCHIVE";
      const entries = await db.auditLog.findMany({ where: { entity: "PersonComment" } });
      expect(entries.map((e) => [e.action, e.newValue])).toEqual([[action, null]]);
      const naming = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM audit_logs
        WHERE strpos(audit_logs::text, ${commentId}) > 0
          OR strpos(audit_logs::text, ${personId}) > 0`;
      expect(naming).toEqual([]);
    },
  );
});

describe("rights", () => {
  it("refuses without a session and for a deactivated account", async () => {
    const { id: personId } = await volunteer();
    const { id: commentId } = await addComment(db, actor, { personId, body: BODY });
    await db.user.update({ where: { id: colleague.userId }, data: { active: false } });
    for (const userId of ["", colleague.userId]) {
      signedIn.userId = userId;
      for (const result of [
        await addCommentAction({ personId, body: BODY }),
        await archiveCommentAction({ commentId }),
      ])
        expect(result).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    }
    expect(await db.personComment.count({ where: { archivedAt: null } })).toBe(1);
    expect(await db.personComment.count()).toBe(1);
  });
});

describe("audit", () => {
  it("never holds the text, neither at creation nor when it is taken off", async () => {
    const person = await volunteer();
    const { id } = await addComment(db, actor, { personId: person.id, body: BODY });
    await archiveComment(db, actor, { commentId: id });
    const entries = await db.auditLog.findMany({ where: { entityId: id }, orderBy: { at: "asc" } });
    expect(entries.map((e) => e.action)).toEqual(["CREATE", "ARCHIVE"]);
    expect(entries[0]?.newValue).toMatchObject({ body: SENSITIVE_MASK, personId: person.id });
    expect(entries.every((e) => e.actorLabel === "Alix Fictive")).toBe(true);
    const [holding] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_logs WHERE strpos(audit_logs::text, 'week-end') > 0`;
    expect(holding?.n).toBe(0);
  });
});
