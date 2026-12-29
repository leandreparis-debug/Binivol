import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { loadActor } from "@/server/auth/loadActor";
import { grantAccount, setActive } from "@/server/services/accounts";
import { makeUser } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The data-only migration of lot 2, run again on accounts made for the test. */
const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((name) =>
  name.endsWith("_deactivate_accounts_without_profile"),
);
const migrate = () =>
  db.$executeRawUnsafe(
    readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8"),
  );

const withSession = async (userId: string) =>
  db.session.create({
    data: { sessionToken: `t-${userId}`, userId, expires: new Date(Date.now() + 3_600_000) },
  });
const users = () =>
  db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, active: true, updatedAt: true } });

beforeEach(async () => {
  await resetDatabase(db);
});

describe("migration deactivate_accounts_without_profile", () => {
  it("deactivates and signs out the active accounts without profile, and only them", async () => {
    const bare = await makeUser(db);
    const holder = await makeUser(db);
    await db.userProfile.create({ data: { userId: holder.id, profile: "LASER" } });
    const off = await makeUser(db, { active: false });
    await withSession(bare.id);
    await withSession(holder.id);

    await migrate();

    const after = new Map((await users()).map((u) => [u.id, u]));
    expect(after.get(bare.id)?.active).toBe(false);
    expect(after.get(holder.id)).toEqual({
      id: holder.id,
      active: true,
      updatedAt: holder.updatedAt,
    });
    expect(after.get(off.id)).toEqual({ id: off.id, active: false, updatedAt: off.updatedAt });
    expect((await db.session.findMany()).map((s) => s.userId)).toEqual([holder.id]);
    expect(await loadActor(db, bare.id)).toBeNull();
    expect(await loadActor(db, holder.id)).not.toBeNull();

    // Running it again changes nothing.
    const before = await users();
    await migrate();
    expect(await users()).toEqual(before);
    expect(await db.session.count()).toBe(1);
  });

  /**
   * Two accounts without profile (`bare`, `bare2`) with sessions, tasks and projects, next to
   * two ordinary ones. Fixed ids, so that two runs can be compared.
   */
  async function scenario() {
    const at = (n: number) => new Date(Date.UTC(2026, 10, n));
    for (const id of ["bare", "bare2", "lea", "tom"]) {
      await makeUser(db, { id, email: `${id}@exemple.org`, name: id });
      await withSession(id);
    }
    await db.userProfile.createMany({
      data: [
        { userId: "lea", profile: "TOPAZE" },
        { userId: "tom", profile: "ACTION" },
      ],
    });
    await db.user.create({
      data: { id: "off", email: "off@exemple.org", name: "off", active: false },
    });
    const member = (
      projectId: string,
      userId: string,
      role: "OWNER" | "MEMBER",
      day: number,
      removedAt: Date | null = null,
    ) => ({ id: `${projectId}-${userId}`, projectId, userId, role, addedAt: at(day), removedAt });
    await db.todoProject.createMany({
      data: ["handed", "shared", "alone", "chain"].map((id) => ({ id, name: id, ownerId: "bare" })),
    });
    await db.todoProjectMember.createMany({
      data: [
        // Handed to Tom: Léa came later, one member is deactivated and older.
        member("handed", "bare", "OWNER", 1),
        member("handed", "off", "MEMBER", 2),
        member("handed", "tom", "MEMBER", 3),
        member("handed", "lea", "MEMBER", 4),
        // Another OWNER remains: nothing changes.
        member("shared", "bare", "OWNER", 1),
        member("shared", "tom", "MEMBER", 2),
        member("shared", "lea", "OWNER", 3),
        // Nobody left: a removed member never inherits.
        member("alone", "bare", "OWNER", 1),
        member("alone", "lea", "MEMBER", 2, at(3)),
        // Goes through the other account without profile, then to Léa.
        member("chain", "bare", "OWNER", 1),
        member("chain", "bare2", "MEMBER", 2),
        member("chain", "lea", "MEMBER", 3),
      ],
    });
    const task = async (id: string, ownerId: string, ...userIds: string[]) => {
      await db.todo.create({ data: { id, ownerId, title: `Tâche fictive ${id}` } });
      await db.todoAssignee.createMany({
        data: userIds.map((userId, i) => ({
          id: `${id}-${userId}`,
          todoId: id,
          userId,
          position: i - 3,
        })),
      });
    };
    await task("own", "bare", "bare");
    await task("confided", "bare", "lea");
    await task("back", "lea", "bare"); // given back to Léa
    await task("both", "lea", "bare", "tom"); // Tom keeps it
    await task("first", "tom", "bare2"); // given back to Tom
    await task("between", "bare", "bare2"); // its author is deactivated too
  }

  /** Everything a deactivation touches, without the dates nor the generated ids. */
  async function state() {
    const [people, sessions, assignees, members, notices, logs] = await Promise.all([
      db.user.findMany({
        orderBy: { id: "asc" },
        select: { id: true, active: true, updatedById: true },
      }),
      db.session.findMany({ orderBy: { userId: "asc" }, select: { userId: true } }),
      db.todoAssignee.findMany(),
      db.todoProjectMember.findMany({ orderBy: { id: "asc" } }),
      db.notification.count(),
      db.auditLog.findMany(),
    ]);
    const isMade = new Set(
      assignees.filter((a) => a.id !== `${a.todoId}-${a.userId}`).map((a) => a.id),
    );
    const ISO = /"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"/g;
    const sorted = (rows: unknown[]) =>
      rows.map((r) => JSON.stringify(r).replace(ISO, '"<date>"')).sort();
    return {
      people,
      sessions,
      members: sorted(members),
      notices,
      assignees: sorted(assignees.map((a) => ({ ...a, id: isMade.has(a.id) ? "<new>" : a.id }))),
      logs: sorted(
        logs.map((l) => [
          l.actorId,
          l.action,
          l.entity,
          isMade.has(l.entityId ?? "") ? "<new>" : l.entityId,
          l.field,
          l.oldValue,
          // jsonb keeps no key order.
          l.newValue !== null && typeof l.newValue === "object"
            ? Object.entries(l.newValue).sort(([a], [b]) => a.localeCompare(b))
            : l.newValue,
        ]),
      ),
    };
  }

  it("leaves the same state as a deactivation by the service", async () => {
    await scenario();
    for (const userId of ["bare", "bare2"]) {
      await setActive(db, { userId: null, label: "CLI" }, { userId, active: false });
    }
    const expected = await state();

    await resetDatabase(db);
    await scenario();
    await migrate();
    expect(await state()).toEqual(expected);

    // The scenario is not empty: what is expected, in clear.
    const active = await db.todoAssignee.findMany({
      where: { removedAt: null },
      orderBy: { todoId: "asc" },
      select: { todoId: true, userId: true },
    });
    expect(active).toEqual([
      { todoId: "back", userId: "lea" },
      { todoId: "between", userId: "bare" },
      { todoId: "both", userId: "tom" },
      { todoId: "confided", userId: "lea" },
      { todoId: "first", userId: "tom" },
    ]);
    const owners = await db.todoProjectMember.findMany({
      where: { role: "OWNER", user: { active: true } },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    expect(owners.map((o) => o.id)).toEqual(["chain-lea", "handed-tom", "shared-lea"]);
    expect(await db.auditLog.count({ where: { actorLabel: "Mise à jour" } })).toBe(
      await db.auditLog.count(),
    );
  });

  it("does nothing on an empty database", async () => {
    await migrate();
    expect(await db.user.count()).toBe(0);
  });

  it("when no account remains, admin:grant opens one again", async () => {
    const only = await makeUser(db);
    await migrate();
    expect(await db.user.count({ where: { active: true } })).toBe(0);
    const { account, created } = await grantAccount(
      db,
      { userId: null, label: "CLI" },
      { email: only.email, profiles: [] },
    );
    expect(created).toBe(false);
    expect(account).toMatchObject({ id: only.id, active: true, profiles: [] });
  });
});
