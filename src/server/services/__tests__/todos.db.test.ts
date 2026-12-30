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
  archiveProject,
  archiveTodo,
  commentTodo,
  createProject,
  createTodo,
  detachTodosFromPerson,
  getProject,
  getTodo,
  listConfidedTodos,
  linkablePerson,
  listMyTodos,
  listProjects,
  personTodos,
  removeProjectMember,
  restoreTodo,
  runTodoDueReminders,
  setProjectMemberRole,
  setTodoCompleted,
  updateProject,
  updateTodo,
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

  it("returns exactly the tasks can(todo.read) allows, for every account", async () => {
    const all = await db.todo.findMany({ where: { archivedAt: null }, select: { id: true } });
    expect(all.length).toBeGreaterThan(50);
    const facts = await Promise.all(all.map((t) => loadTodoFacts(db, t.id)));
    for (const key of USERS.map((u) => u.key)) {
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
    for (const key of USERS.map((u) => u.key)) {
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
    for (const key of USERS.map((u) => u.key)) {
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

  it("a task I passed on appears in « Confiées », with who has it, and leaves with its state", async () => {
    // Received from TOPAZE, passed by ACTION to LASER.
    const { id } = await createTodo(db, who("topaze"), {
      title: "Tâche transmise (fictive)",
      assigneeIds: [who("action").userId],
    });
    const confided = async (key: string) =>
      (await listConfidedTodos(db, who(key), new Date())).find((t) => t.id === id);
    expect(await confided("action")).toBeUndefined();
    await updateTodo(db, who("action"), { todoId: id, assigneeIds: [who("laser").userId] });
    expect((await confided("action"))?.assignees.map((a) => a.id)).toEqual([who("laser").userId]);
    expect(await confided("topaze")).toBeDefined();
    expect(await confided("laser")).toBeUndefined();
    await setTodoCompleted(db, who("laser"), { todoId: id, completed: true });
    expect((await confided("action"))?.completedAt).not.toBeNull();
  });

  it("a task given back to its author is private again: not in the « Confiées » of who refused it", async () => {
    const { id } = await createTodo(db, who("topaze"), {
      title: "Tâche refusée (fictive)",
      assigneeIds: [who("action").userId],
    });
    await withdrawFromTodo(db, who("action"), { todoId: id });
    const facts = await loadTodoFacts(db, id);
    expect(facts && isPrivateTodo(facts)).toBe(true);
    for (const key of ["action", "topaze"])
      expect(
        (await listConfidedTodos(db, who(key), new Date())).map((t) => t.id),
        key,
      ).not.toContain(id);
  });

  it("a task of a project passed on to its author stays in « Confiées »: it is shared", async () => {
    const { id: projectId } = await createProject(db, who("laser"), {
      name: "Projet partagé (fictif)",
    });
    for (const key of ["topaze", "action"])
      await addProjectMember(db, who("laser"), { projectId, userId: who(key).userId });
    const { id } = await createTodo(db, who("topaze"), {
      title: "Tâche de projet rendue (fictive)",
      projectId,
      assigneeIds: [who("action").userId],
    });
    await updateTodo(db, who("action"), { todoId: id, assigneeIds: [who("topaze").userId] });
    const confided = async (key: string) =>
      (await listConfidedTodos(db, who(key), new Date())).map((t) => t.id);
    expect(await confided("action")).toContain(id);
    // Her own task in her own list: she entrusts it to nobody.
    expect(await confided("topaze")).not.toContain(id);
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
    ).rejects.toThrow("au moins un responsable du projet");
    await expect(
      removeProjectMember(db, who("laser"), { projectId: id, userId: who("laser").userId }),
    ).rejects.toThrow("au moins un responsable du projet");
    // Anybody manages the project, a MEMBER as well as an account outside it.
    await addProjectMember(db, who("action"), { projectId: id, userId: who("format").userId });
    await addProjectMember(db, who("diamant"), { projectId: id, userId: who("topaze").userId });
    const { project } = await getProject(db, who("laser"), id);
    expect(project.members).toHaveLength(4);
  });
});

describe("the same tasks and projects for every responsible", () => {
  const noFunction = (): Actor => ({ ...who("laser"), profiles: new Set() });

  it("every active project is listed, mine first, then the others", async () => {
    const { mine, others } = await listProjects(db, who("action"));
    expect(mine.map((p) => p.id)).toContain("seed_tp_forum");
    expect(others.map((p) => p.id)).toContain("seed_tp_recrutement");
    expect(mine.every((p) => p.isMember)).toBe(true);
    expect(others.some((p) => p.isMember)).toBe(false);
    const active = await db.todoProject.count({ where: { archivedAt: null } });
    for (const actor of [who("action"), who("topaze"), noFunction()]) {
      const lists = await listProjects(db, actor);
      expect(lists.mine.length + lists.others.length).toBe(active);
      expect([...lists.mine, ...lists.others].every((p) => p.canManage)).toBe(true);
    }
  });

  it("the project of somebody else is opened, renamed, archived and still offered for restoring", async () => {
    const { id } = await createProject(db, who("diamant"), { name: "Projet d'une autre" });
    await updateProject(db, noFunction(), { projectId: id, name: "Projet renommé" });
    const { project } = await getProject(db, noFunction(), id);
    expect(project).toMatchObject({ name: "Projet renommé", isMember: false, canManage: true });
    await archiveProject(db, noFunction(), { projectId: id });
    for (const key of ["laser", "diamant"]) {
      const { mine, others, archived } = await listProjects(db, who(key));
      expect([...mine, ...others].map((p) => p.id)).not.toContain(id);
      expect(archived.map((p) => p.id)).toContain(id);
    }
  });

  it("a shared task may be managed by everybody, a private one by its author", async () => {
    const shared = await createTodo(db, who("topaze"), {
      title: "Confiée",
      assigneeIds: [who("action").userId],
    });
    expect((await getTodo(db, who("laser"), shared.id)).canManage).toBe(true);
    await updateTodo(db, noFunction(), { todoId: shared.id, title: "Confiée, corrigée" });
    expect((await getTodo(db, who("topaze"), shared.id)).title).toBe("Confiée, corrigée");
    const mine = await createTodo(db, who("topaze"), { title: "Pour moi seul" });
    expect((await getTodo(db, who("topaze"), mine.id)).canManage).toBe(true);
    await expect(
      updateTodo(db, noFunction(), { todoId: mine.id, title: "Lue par un autre" }),
    ).rejects.toThrow("Tâche introuvable.");
  });

  it("moves a task into the project of somebody else with its new assignees, in one write", async () => {
    const { id } = await createTodo(db, who("topaze"), {
      title: "À ranger",
      assigneeIds: [who("laser").userId],
    });
    // LASER is no member: neither the project nor the assignees change.
    await expect(
      updateTodo(db, who("action"), {
        todoId: id,
        projectId: "seed_tp_recrutement",
        assigneeIds: [who("laser").userId],
      }),
    ).rejects.toThrow("ses membres");
    expect((await loadTodoFacts(db, id))?.hasProject).toBe(false);
    await updateTodo(db, who("action"), {
      todoId: id,
      projectId: "seed_tp_recrutement",
      assigneeIds: [who("diamant").userId],
    });
    expect(await loadTodoFacts(db, id)).toMatchObject({
      hasProject: true,
      assigneeIds: [who("diamant").userId],
    });
    // Taken out of the project and confided at once: never private in between.
    await updateTodo(db, who("action"), {
      todoId: id,
      projectId: null,
      assigneeIds: [who("laser").userId],
    });
    expect(await loadTodoFacts(db, id)).toMatchObject({
      hasProject: false,
      assigneeIds: [who("laser").userId],
    });
    await archiveTodo(db, who("action"), { todoId: id });
  });

  it("a task keeps its project although a former member still has it", async () => {
    const { id: projectId } = await createProject(db, who("laser"), {
      name: "Ancien membre",
      memberIds: [who("format").userId],
    });
    const { id } = await createTodo(db, who("format"), { title: "Faite", projectId });
    await setTodoCompleted(db, who("format"), { todoId: id, completed: true });
    await removeProjectMember(db, who("laser"), { projectId, userId: who("format").userId });
    await updateTodo(db, who("action"), { todoId: id, projectId, title: "Faite, corrigée" });
    expect((await getTodo(db, who("action"), id)).title).toBe("Faite, corrigée");
  });

  it("the page of a person shows every task but the private ones of the others", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE" },
      orderBy: { ref: "desc" },
    });
    const add = (title: string, assigneeIds?: string[]) =>
      createTodo(db, who("topaze"), {
        title,
        personId: person.id,
        ...(assigneeIds ? { assigneeIds } : {}),
      });
    const shared = await add("Partagée", [who("diamant").userId]);
    const secret = await add("Privée");
    const seen = async (actor: Actor) => (await personTodos(db, actor, person.id)).map((t) => t.id);
    for (const actor of [who("laser"), who("diamant"), noFunction()]) {
      expect(await seen(actor)).toContain(shared.id);
      expect(await seen(actor)).not.toContain(secret.id);
    }
    expect(await seen(who("topaze"))).toEqual(expect.arrayContaining([shared.id, secret.id]));
  });

  it("anybody may be linked to a task, by every account: a candidate, an archived person", async () => {
    const candidate = await db.person.findFirstOrThrow({ where: { status: "CANDIDATE" } });
    const archived = await db.person.findFirstOrThrow({ where: { status: "LEFT" } });
    await db.person.update({ where: { id: archived.id }, data: { archivedAt: day } });
    for (const { id, ref } of [candidate, archived]) {
      expect((await linkablePerson(db, noFunction(), ref))?.id).toBe(id);
      const todo = await createTodo(db, noFunction(), { title: "Liée", personId: id });
      expect((await getTodo(db, noFunction(), todo.id)).person).toMatchObject({
        state: "visible",
        ref,
        canOpen: true,
      });
    }
    await db.person.update({ where: { id: archived.id }, data: { archivedAt: null } });
  });

  it("the bell only tells the author, the assignees and the members", async () => {
    await db.notification.deleteMany();
    const { id: projectId } = await createProject(db, who("diamant"), {
      name: "Projet discret",
      memberIds: [who("format").userId],
    });
    const { id } = await createTodo(db, who("diamant"), {
      title: "Discrète",
      projectId,
      assigneeIds: [who("format").userId],
    });
    await updateTodo(db, who("laser"), { todoId: id, title: "Discrète, corrigée" });
    await commentTodo(db, who("laser"), { todoId: id, body: "Vu." });
    await setTodoCompleted(db, who("laser"), { todoId: id, completed: true });
    await updateTodo(db, who("laser"), { todoId: id, assigneeIds: [who("diamant").userId] });
    const told = await db.notification.findMany({ distinct: ["userId"] });
    expect(told.map((n) => n.userId).sort()).toEqual(
      [who("diamant").userId, who("format").userId].sort(),
    );
  });
});

describe("a task is never lost", () => {
  const listed = async (key: string, id: string) =>
    (await listMyTodos(db, who(key))).open.some((t) => t.id === id);
  const told = (key: string, todoId: string, title: string) =>
    db.notification.count({
      where: { userId: who(key).userId, href: { contains: todoId }, title: { contains: title } },
    });
  /** A task of FORMAT in a project of LASER, left with nobody. */
  async function orphan() {
    const { id: projectId } = await createProject(db, who("laser"), {
      name: "Projet quitté",
      memberIds: [who("format").userId],
    });
    const { id } = await createTodo(db, who("format"), { title: "Sans personne", projectId });
    await removeProjectMember(db, who("laser"), { projectId, userId: who("format").userId });
    expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([]);
    return { id, projectId };
  }
  async function whileInactive(key: string, run: () => Promise<void>) {
    const { userId } = who(key);
    await db.user.update({ where: { id: userId }, data: { active: false } });
    try {
      await run();
    } finally {
      await db.user.update({ where: { id: userId }, data: { active: true } });
    }
  }

  it("taken out of its project without anybody, it returns to its author, who is told", async () => {
    const { id } = await orphan();
    await updateTodo(db, who("action"), { todoId: id, projectId: null });
    expect(await listed("format", id)).toBe(true);
    expect(await told("format", id, "revient dans ta liste")).toBe(1);
    // By the author herself: in her list, no bell.
    const own = await orphan();
    await updateTodo(db, who("format"), { todoId: own.id, projectId: null });
    expect(await listed("format", own.id)).toBe(true);
    expect(await told("format", own.id, "revient")).toBe(0);
  });

  it("nobody left and the author's account inactive: it goes to who does the change", async () => {
    const moved = await orphan();
    const { id: emptied } = await createTodo(db, who("format"), {
      title: "À reprendre",
      assigneeIds: [who("laser").userId],
    });
    await whileInactive("format", async () => {
      await updateTodo(db, who("action"), { todoId: moved.id, projectId: null });
      await updateTodo(db, who("action"), { todoId: emptied, assigneeIds: [] });
      for (const id of [moved.id, emptied]) {
        expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([who("action").userId]);
        expect(await listed("action", id)).toBe(true);
      }
      // She is the last one: refusing it would lose it.
      await expect(withdrawFromTodo(db, who("action"), { todoId: emptied })).rejects.toThrow(
        "Confie-la d'abord à quelqu'un d'autre",
      );
      expect(await listed("action", emptied)).toBe(true);
    });
  });

  it("two people refusing the same task at the same time leave it to its author", async () => {
    for (let i = 0; i < 5; i += 1) {
      const { id } = await createTodo(db, who("diamant"), {
        title: "Refusée deux fois",
        assigneeIds: [who("laser").userId, who("format").userId],
      });
      await Promise.all(
        ["laser", "format"].map((key) => withdrawFromTodo(db, who(key), { todoId: id })),
      );
      expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([who("diamant").userId]);
    }
  });

  it("a deactivated assignee: back to the author, or to who deactivates when she is gone too", async () => {
    const { id } = await createTodo(db, who("format"), {
      title: "Chez Noa",
      assigneeIds: [who("laser").userId],
    });
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: false });
    expect(await listed("format", id)).toBe(true);
    expect(await told("format", id, "revient dans ta liste")).toBe(1);
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: true });

    await updateTodo(db, who("format"), { todoId: id, assigneeIds: [who("laser").userId] });
    await whileInactive("format", async () => {
      await setActive(db, who("topaze"), { userId: who("laser").userId, active: false });
      expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([who("topaze").userId]);
    });
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: true });
  });

  it("a deactivated assignee: what is done or deleted goes back silently, never to who deactivates", async () => {
    const give = async (title: string) =>
      (await createTodo(db, who("format"), { title, assigneeIds: [who("laser").userId] })).id;
    const [open, done, archived] = [
      await give("Ouverte"),
      await give("Faite"),
      await give("Supprimée"),
    ];
    await setTodoCompleted(db, who("laser"), { todoId: done, completed: true });
    await archiveTodo(db, who("format"), { todoId: archived });
    const holders = async (id: string) => (await loadTodoFacts(db, id))?.assigneeIds;
    const cycle = async () => {
      await setActive(db, who("topaze"), { userId: who("laser").userId, active: false });
      await setActive(db, who("topaze"), { userId: who("laser").userId, active: true });
    };
    await cycle();
    for (const id of [open, done, archived]) {
      expect(await holders(id)).toEqual([who("format").userId]);
    }
    expect(await told("format", open, "revient dans ta liste")).toBe(1);
    for (const id of [done, archived]) expect(await told("format", id, "revient")).toBe(0);

    for (const id of [open, done, archived]) {
      await db.todoAssignee.updateMany({
        where: { todoId: id, removedAt: null },
        data: { removedAt: new Date() },
      });
      await db.todoAssignee.create({ data: { todoId: id, userId: who("laser").userId } });
    }
    await whileInactive("format", cycle);
    expect(await holders(open)).toEqual([who("topaze").userId]);
    for (const id of [done, archived]) {
      expect(await holders(id)).toEqual([who("format").userId]);
      expect(await told("topaze", id, "revient")).toBe(0);
    }
  });

  it("the author cannot leave her own task with nobody", async () => {
    const { id } = await createTodo(db, who("format"), { title: "À moi" });
    await expect(withdrawFromTodo(db, who("format"), { todoId: id })).rejects.toThrow(
      "Tu es la seule personne à avoir cette tâche.",
    );
    expect(await listed("format", id)).toBe(true);
    // Somebody else has it: she may leave.
    await updateTodo(db, who("format"), {
      todoId: id,
      assigneeIds: [who("format").userId, who("action").userId],
    });
    await withdrawFromTodo(db, who("format"), { todoId: id });
    expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([who("action").userId]);
  });

  it("finished twice: the second is told it was already done, and changes nothing", async () => {
    const { id } = await createTodo(db, who("topaze"), {
      title: "Compter les lots",
      assigneeIds: [who("topaze").userId, who("laser").userId],
    });
    expect(await setTodoCompleted(db, who("laser"), { todoId: id, completed: true })).toEqual({
      id,
      already: false,
    });
    expect(await setTodoCompleted(db, who("topaze"), { todoId: id, completed: true })).toEqual({
      id,
      already: true,
    });
    expect(await db.todo.findUniqueOrThrow({ where: { id } })).toMatchObject({
      completedById: who("laser").userId,
    });
  });

  it("the private task of somebody else answers like an unknown one, for every change", async () => {
    const { id } = await createTodo(db, who("topaze"), { title: "Secrète" });
    const refusal = (run: Promise<unknown>) =>
      run.then(
        () => null,
        (error: unknown) =>
          error instanceof DomainError ? { code: error.code, message: error.message } : error,
      );
    const changes: ((todoId: string) => Promise<unknown>)[] = [
      (todoId) => setTodoCompleted(db, who("laser"), { todoId, completed: true }),
      (todoId) => archiveTodo(db, who("laser"), { todoId }),
      (todoId) => restoreTodo(db, who("laser"), { todoId }),
      (todoId) => commentTodo(db, who("laser"), { todoId, body: "Vu." }),
      (todoId) => withdrawFromTodo(db, who("laser"), { todoId }),
      // Even with another mistake in the same call.
      (todoId) => updateTodo(db, who("laser"), { todoId, personId: "inconnue" }),
      (todoId) => updateTodo(db, who("laser"), { todoId, projectId: "inconnu" }),
    ];
    for (const change of changes) {
      const unknown = await refusal(change("tache-inconnue"));
      expect(unknown).toEqual({ code: "NOT_FOUND", message: "Tâche introuvable." });
      expect(await refusal(change(id))).toEqual(unknown);
    }
  });

  it("a reactivated account finds its private tasks again, and nobody saw them", async () => {
    const { id } = await createTodo(db, who("laser"), { title: "Rien qu'à moi" });
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: false });
    expect(await visibleTodoIds(db, who("topaze").userId)).not.toContain(id);
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: true });
    expect(await listed("laser", id)).toBe(true);
  });

  it("unticking everybody on a project task says what to do when the author is no member", async () => {
    const { id: projectId } = await createProject(db, who("laser"), { name: "Sans l'auteur" });
    const { id } = await createTodo(db, who("format"), {
      title: "Confiée à Noa",
      projectId,
      assigneeIds: [who("laser").userId],
    });
    await expect(updateTodo(db, who("action"), { todoId: id, assigneeIds: [] })).rejects.toThrow(
      "L'auteur de cette tâche n'est pas membre du projet. Choisis au moins un membre, ou ajoute l'auteur au projet.",
    );
    await whileInactive("format", async () => {
      await expect(updateTodo(db, who("action"), { todoId: id, assigneeIds: [] })).rejects.toThrow(
        "Choisis au moins un membre du projet.",
      );
    });
    expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([who("laser").userId]);
  });

  it("an assignee who left the project does not block adding a member", async () => {
    const { id: projectId } = await createProject(db, who("laser"), {
      name: "Avec une ancienne",
      memberIds: [who("diamant").userId],
    });
    const { id } = await createTodo(db, who("format"), {
      title: "Rendue à son auteur",
      projectId,
      assigneeIds: [who("diamant").userId],
    });
    await withdrawFromTodo(db, who("diamant"), { todoId: id });
    const { userId: author } = who("format");
    expect((await loadTodoFacts(db, id))?.assigneeIds).toEqual([author]);
    const both = [author, who("laser").userId];
    await updateTodo(db, who("action"), { todoId: id, assigneeIds: both });
    expect(new Set((await loadTodoFacts(db, id))?.assigneeIds)).toEqual(new Set(both));
  });

  it("the author is told when somebody else deletes her task, without its note", async () => {
    const { id } = await createTodo(db, who("format"), {
      title: "À supprimer",
      note: "Note fictive",
      assigneeIds: [who("laser").userId],
    });
    const notices = () =>
      db.notification.findMany({ where: { dedupeKey: { startsWith: `todo:archived:${id}` } } });
    await archiveTodo(db, who("action"), { todoId: id });
    const [notice, ...others] = await notices();
    expect(others).toEqual([]);
    expect(notice).toMatchObject({
      userId: who("format").userId,
      title: `${who("action").name} a supprimé une tâche`,
      href: "/a-faire",
    });
    expect(notice?.body).toBe("À supprimer. Tu peux la restaurer pendant 30 jours.");
    await restoreTodo(db, who("format"), { todoId: id });
    await archiveTodo(db, who("format"), { todoId: id });
    expect(await notices()).toHaveLength(1);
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

  it("two members as old as each other: the project goes to the first id", async () => {
    const { id: projectId } = await createProject(db, who("laser"), { name: "Ex aequo" });
    // Written in the other order, so that the order of the table does not decide.
    for (const [id, key] of [
      ["zz-tie", "action"],
      ["aa-tie", "format"],
    ] as const) {
      await db.todoProjectMember.create({
        data: { id, projectId, userId: who(key).userId, addedAt: day },
      });
    }
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: false });
    const roles = await db.todoProjectMember.findMany({
      where: { id: { in: ["aa-tie", "zz-tie"] } },
      orderBy: { id: "asc" },
      select: { role: true },
    });
    expect(roles.map((r) => r.role)).toEqual(["OWNER", "MEMBER"]);
    await setActive(db, who("topaze"), { userId: who("laser").userId, active: true });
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
