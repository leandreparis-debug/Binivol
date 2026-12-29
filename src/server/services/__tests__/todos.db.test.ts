import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { DomainError } from "@/server/errors";
import { can, isPrivateTodo } from "@/server/policy/can";
import { loadTodoFacts } from "@/server/policy/todoFacts";
import type { Actor } from "@/server/policy/types";
import { setActive } from "@/server/services/accounts";
import {
  addProjectMember,
  archiveTodo,
  commentTodo,
  createProject,
  createTodo,
  detachTodosFromPerson,
  getProject,
  getTodo,
  listConfidedTodos,
  listMyTodos,
  removeProjectMember,
  restoreTodo,
  runTodoDueReminders,
  setProjectMemberRole,
  setTodoCompleted,
  visibleTodoIds,
  withdrawFromTodo,
} from "@/server/services/todos";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const user of USERS) {
    const row = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(user.key) } });
    const actor = await loadActor(db, row.id);
    if (!actor) throw new Error(user.key);
    actors[user.key] = actor;
  }
}, 180_000);

describe("todoVisibleSql mirrors can() on the seed", () => {
  const NO_FUNCTION = "sans-fonction";

  beforeAll(async () => {
    const bare = await db.user.create({
      data: { name: "Charlie Démo", email: "demo.sans-fonction@binivol.test", active: true },
    });
    actors[NO_FUNCTION] = {
      userId: bare.id,
      name: bare.name,
      email: bare.email,
      profiles: new Set(),
    };
  });

  it("returns exactly the tasks can(todo.read) allows, for every account", async () => {
    const all = await db.todo.findMany({ where: { archivedAt: null }, select: { id: true } });
    expect(all.length).toBeGreaterThan(50);
    const facts = await Promise.all(all.map((t) => loadTodoFacts(db, t.id)));
    for (const key of [...USERS.map((u) => u.key), NO_FUNCTION]) {
      const actor = who(key);
      const expected = facts
        .filter((f) => f !== null && can(actor, "todo.read", { todo: f }).allowed)
        .map((f) => f?.todoId)
        .sort();
      const sql = (await visibleTodoIds(db, actor.userId)).sort();
      expect(sql, key).toEqual(expected);
      expect(sql.length, key).toBeGreaterThan(0);
    }
  });

  it("the private task of somebody else is never returned, whatever the function", async () => {
    const facts = await loadTodoFacts(db, "seed_todo_laser_late");
    expect(facts && isPrivateTodo(facts)).toBe(true);
    for (const key of [...USERS.map((u) => u.key), NO_FUNCTION]) {
      const ids = await visibleTodoIds(db, who(key).userId);
      expect(ids.includes("seed_todo_laser_late"), key).toBe(key === "laser");
    }
  });

  it("confided, taken back, filed in a project: the SQL follows can() at each step", async () => {
    const topaze = who("topaze").userId;
    const laser = who("laser").userId;
    const outsider = who(NO_FUNCTION);
    const seen = async (id: string) => {
      const facts = await loadTodoFacts(db, id);
      if (!facts) throw new Error(id);
      const allowed = can(outsider, "todo.read", { todo: facts }).allowed;
      expect((await visibleTodoIds(db, outsider.userId)).includes(id)).toBe(allowed);
      return allowed;
    };
    // Assigned to somebody else only: the author is not an assignee.
    const { id } = await db.todo.create({
      data: { ownerId: topaze, title: "Tâche fictive", assignees: { create: { userId: laser } } },
      select: { id: true },
    });
    expect(await seen(id)).toBe(true);
    // A removed assignment does not count any more.
    await db.todoAssignee.updateMany({ where: { todoId: id }, data: { removedAt: new Date() } });
    expect(await seen(id)).toBe(false);
    // A project without any member, even archived, is still a project.
    const project = await db.todoProject.create({
      data: { name: "Projet fictif", ownerId: topaze, archivedAt: new Date() },
      select: { id: true },
    });
    await db.todo.update({ where: { id }, data: { projectId: project.id } });
    expect(await seen(id)).toBe(true);
    await db.todo.update({ where: { id }, data: { archivedAt: new Date() } });
  });

  it("assignee with a deactivated account, assignment still active: shared for both", async () => {
    // `setActive` releases the assignments; written directly, only `removedAt` counts.
    const inactive = await db.user.create({
      data: { name: "Dominique Démo", email: "demo.inactif@binivol.test", active: false },
    });
    const { id } = await db.todo.create({
      data: {
        ownerId: who("topaze").userId,
        title: "Tâche fictive",
        assignees: { create: { userId: inactive.id } },
      },
      select: { id: true },
    });
    const facts = await loadTodoFacts(db, id);
    if (!facts) throw new Error(id);
    expect(isPrivateTodo(facts)).toBe(false);
    for (const key of [...USERS.map((u) => u.key), NO_FUNCTION]) {
      expect(can(who(key), "todo.read", { todo: facts }).allowed).toBe(true);
      expect(await visibleTodoIds(db, who(key).userId)).toContain(id);
    }
    await db.todo.update({ where: { id }, data: { archivedAt: new Date() } });
  });
});

describe("lists", () => {
  it("« Ma liste » holds the tasks assigned to me, projects included; « Confiées » the others", async () => {
    const mine = await listMyTodos(db, who("action"), { now: day });
    const titles = mine.open.map((t) => t.id);
    expect(titles).toContain("seed_todo_action_late");
    expect(titles).toContain("seed_todo_shared");
    expect(titles).toContain("seed_todo_forum_2");
    // Confided by TOPAZE to ACTION (the next demo account).
    expect(titles).toContain("seed_todo_topaze_confided");
    const confided = await listConfidedTodos(db, who("topaze"), day);
    expect(confided.map((t) => t.id)).toContain("seed_todo_topaze_confided");
  });

  it("the person linked to a task is shown to every reader", async () => {
    const todo = await getTodo(db, who("action"), "seed_todo_hidden_person");
    expect(todo.person?.state).toBe("visible");
    const own = await getTodo(db, who("diamant"), "seed_todo_hidden_person");
    expect(own.person).toEqual(todo.person);
  });

  it("an outsider gets « not found », not the task", async () => {
    await expect(getTodo(db, who("laser"), "seed_todo_topaze_late")).rejects.toBeInstanceOf(
      DomainError,
    );
  });
});

describe("writes", () => {
  it("a shared task checked by one is done for the others; the author is notified", async () => {
    const { id } = await createTodo(db, who("topaze"), {
      title: "Tâche partagée de test",
      assigneeIds: [who("action").userId, who("laser").userId],
    });
    await setTodoCompleted(db, who("laser"), { todoId: id, completed: true });
    const seen = await getTodo(db, who("action"), id);
    expect(seen.completedAt).not.toBeNull();
    expect(seen.completedBy?.id).toBe(who("laser").userId);
    const notices = await db.notification.count({
      where: { userId: who("topaze").userId, dedupeKey: { startsWith: `todo:done:${id}` } },
    });
    expect(notices).toBe(1);
  });

  it("the title and the note never reach the audit log", async () => {
    const { id } = await createTodo(db, who("format"), {
      title: "Titre confidentiel 7f3a",
      note: "Note confidentielle 7f3a",
    });
    const logs = await db.auditLog.findMany({ where: { entityId: id } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain("7f3a");
  });

  it("archive, then restore within 30 days, never after", async () => {
    const { id } = await createTodo(db, who("format"), { title: "À archiver" });
    await archiveTodo(db, who("format"), { todoId: id });
    expect((await visibleTodoIds(db, who("format").userId)).includes(id)).toBe(false);
    await restoreTodo(db, who("format"), { todoId: id });
    expect((await visibleTodoIds(db, who("format").userId)).includes(id)).toBe(true);
    await archiveTodo(db, who("format"), { todoId: id });
    const later = new Date(Date.now() + 31 * 86_400_000);
    await expect(restoreTodo(db, who("format"), { todoId: id }, later)).rejects.toThrow("30 jours");
  });

  it("anybody may archive a confided task, only its author a private one", async () => {
    const { id } = await createTodo(db, who("topaze"), {
      title: "Confiée puis archivée",
      assigneeIds: [who("laser").userId],
    });
    await archiveTodo(db, who("action"), { todoId: id });
    expect((await db.todo.findUniqueOrThrow({ where: { id } })).archivedAt).not.toBeNull();
    const mine = await createTodo(db, who("topaze"), { title: "Pour moi seul" });
    await expect(archiveTodo(db, who("action"), { todoId: mine.id })).rejects.toThrow(
      "Tâche introuvable.",
    );
  });

  it("« Ce n'est pas pour moi » removes me and gives the task back to its author", async () => {
    const { id } = await createTodo(db, who("diamant"), {
      title: "Pour Noa",
      assigneeIds: [who("format").userId],
    });
    await withdrawFromTodo(db, who("format"), { todoId: id });
    const facts = await loadTodoFacts(db, id);
    expect(facts?.assigneeIds).toEqual([who("diamant").userId]);
    expect(
      await db.notification.count({
        where: { userId: who("diamant").userId, title: { contains: "refusé" } },
      }),
    ).toBeGreaterThan(0);
  });

  it("a confided task can only go to an active responsible", async () => {
    await expect(
      createTodo(db, who("topaze"), { title: "x", assigneeIds: ["nobody"] }),
    ).rejects.toThrow("responsable actif");
  });
});

describe("projects", () => {
  it("created with two members, commented; a removed member still sees it, like everybody", async () => {
    const { id } = await createProject(db, who("laser"), {
      name: "Projet de test",
      memberIds: [who("format-gp").userId],
    });
    const { id: todoId } = await createTodo(db, who("format-gp"), {
      title: "Tâche du projet",
      projectId: id,
    });
    await commentTodo(db, who("laser"), { todoId, body: "Commentaire de test" });
    expect(
      await db.notification.count({
        where: { userId: who("format-gp").userId, dedupeKey: { startsWith: "todo:comment:" } },
      }),
    ).toBeGreaterThan(0);
    await removeProjectMember(db, who("laser"), { projectId: id, userId: who("format-gp").userId });
    for (const key of ["format-gp", "action"]) {
      const { todos } = await getProject(db, who(key), id);
      expect(todos.map((t) => t.id)).toEqual([todoId]);
    }
    // Her assignment on the open task went with the membership.
    expect((await loadTodoFacts(db, todoId))?.assigneeIds).toEqual([]);
  });

  it("keeps at least one OWNER", async () => {
    const { id } = await createProject(db, who("laser"), { name: "Un seul OWNER" });
    await addProjectMember(db, who("laser"), { projectId: id, userId: who("action").userId });
    await expect(
      setProjectMemberRole(db, who("laser"), {
        projectId: id,
        userId: who("laser").userId,
        role: "MEMBER",
      }),
    ).rejects.toThrow("au moins un OWNER");
    await expect(
      removeProjectMember(db, who("laser"), { projectId: id, userId: who("laser").userId }),
    ).rejects.toThrow("au moins un OWNER");
    // Anybody manages the project, a MEMBER as well as an account outside it.
    await addProjectMember(db, who("action"), { projectId: id, userId: who("format").userId });
    await addProjectMember(db, who("diamant"), { projectId: id, userId: who("topaze").userId });
    const { project } = await getProject(db, who("laser"), id);
    expect(project.members).toHaveLength(4);
  });
});

describe("system", () => {
  it("the daily task notifies tasks due today once, even when replayed", async () => {
    const first = await runTodoDueReminders(db, day);
    expect(first).toBeGreaterThan(0);
    expect(await runTodoDueReminders(db, day)).toBe(0);
    const keys = await db.notification.findMany({
      where: { dedupeKey: { startsWith: "todo:due:" } },
      select: { userId: true, dedupeKey: true },
    });
    expect(new Set(keys.map((k) => `${k.userId}:${k.dedupeKey}`)).size).toBe(keys.length);
  });

  it("the purge detaches the tasks from the person, without deleting them", async () => {
    const todo = await db.todo.findUniqueOrThrow({ where: { id: "seed_todo_topaze_person" } });
    expect(todo.personId).not.toBeNull();
    await db.$transaction((tx) => detachTodosFromPerson(tx, todo.personId ?? ""));
    const after = await db.todo.findUniqueOrThrow({ where: { id: todo.id } });
    expect(after.personId).toBeNull();
    expect(after.title).toBe(todo.title);
  });

  it("deactivating an account removes its assignments and hands its projects to the oldest member", async () => {
    // Recrutement printemps: diamant is the only OWNER; topaze joined first.
    await setActive(db, who("topaze"), { userId: who("diamant").userId, active: false });
    const assigned = await db.todoAssignee.count({
      where: { userId: who("diamant").userId, removedAt: null },
    });
    expect(assigned).toBe(0);
    const heir = await db.todoProjectMember.findFirstOrThrow({
      where: { projectId: "seed_tp_recrutement", userId: who("topaze").userId, removedAt: null },
    });
    expect(heir.role).toBe("OWNER");
    // Tasks she confided stay visible to their assignee.
    expect(await visibleTodoIds(db, who("format-diamant").userId)).toContain(
      "seed_todo_diamant_confided",
    );
    await setActive(db, who("topaze"), { userId: who("diamant").userId, active: true });
  });
});
