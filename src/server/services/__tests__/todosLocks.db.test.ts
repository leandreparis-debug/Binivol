import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadActor } from "@/server/auth/loadActor";
import type { Tx } from "@/server/db";
import { DomainError } from "@/server/errors";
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
  removeProjectMember,
  reorderMyTodos,
  restoreTodo,
  setTodoCompleted,
  updateTodo,
} from "@/server/services/todos";
import { makePerson, makeUser } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

/** Two changes at the same moment: one waits for the other, then reads again. */
const db = getTestDb();
let author: Actor;
let lea: Actor;
let tom: Actor;

const actorOf = async (name: string): Promise<Actor> => {
  const user = await makeUser(db, { name });
  const actor = await loadActor(db, user.id);
  if (!actor) throw new Error(name);
  return actor;
};

beforeAll(async () => {
  author = await actorOf("Alex Démo");
  lea = await actorOf("Léa Démo");
  tom = await actorOf("Tom Démo");
});

beforeEach(async () => {
  await db.user.update({ where: { id: lea.userId }, data: { active: true } });
});

const isWaiting = async () =>
  (
    await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`
  )[0]?.n !== 0;

/**
 * Runs `second` while `first` is done but not committed, then commits it once
 * `second` waits for it (or has ended without waiting). Returns the refusal
 * of `second`, or null.
 */
async function during(first: (tx: Tx) => Promise<unknown>, second: () => Promise<unknown>) {
  let ended = false;
  let result: Promise<unknown> = Promise.resolve(null);
  await db.$transaction(async (tx) => {
    await first(tx);
    result = second()
      .then(
        () => null,
        (error: unknown) => error,
      )
      .finally(() => {
        ended = true;
      });
    for (let i = 0; i < 100 && !ended && !(await isWaiting()); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  return result;
}

const assignees = async (id: string) => (await loadTodoFacts(db, id))?.assigneeIds;
const project = async (...members: Actor[]) =>
  (
    await createProject(db, author, {
      name: "Projet fictif",
      memberIds: members.map((m) => m.userId),
    })
  ).id;
const task = async (assignee: Actor, projectId: string | null = null) =>
  (
    await createTodo(db, author, {
      title: "Tâche fictive",
      projectId,
      assigneeIds: [assignee.userId],
    })
  ).id;

describe("a member removed at the same moment", () => {
  it("gets no new task of the project", async () => {
    const projectId = await project(lea);
    const refusal = await during(
      (tx) => removeProjectMember(tx, author, { projectId, userId: lea.userId }),
      () => task(lea, projectId),
    );
    expect(refusal).toMatchObject({ message: expect.stringContaining("ses membres") as string });
    expect(await db.todo.count({ where: { projectId } })).toBe(0);
  });

  it("gets no task moved into the project", async () => {
    const projectId = await project(lea);
    const todoId = await task(lea);
    const refusal = await during(
      (tx) => removeProjectMember(tx, author, { projectId, userId: lea.userId }),
      () => updateTodo(db, tom, { todoId, projectId }),
    );
    expect(refusal).toMatchObject({ message: expect.stringContaining("ses membres") as string });
    expect(await loadTodoFacts(db, todoId)).toMatchObject({ hasProject: false });
  });

  it("gets no task of the project confided to her", async () => {
    const projectId = await project(lea, tom);
    const todoId = await task(tom, projectId);
    const refusal = await during(
      (tx) => removeProjectMember(tx, author, { projectId, userId: lea.userId }),
      () => updateTodo(db, tom, { todoId, assigneeIds: [lea.userId] }),
    );
    expect(refusal).toMatchObject({ message: expect.stringContaining("ses membres") as string });
    expect(await assignees(todoId)).toEqual([tom.userId]);
  });

  it("the task has just gone to another project: the change is asked again", async () => {
    const [from, to] = [await project(lea), await project(lea)];
    const todoId = await task(lea, from);
    const refusal = await during(
      (tx) => updateTodo(tx, author, { todoId, projectId: to }),
      () => updateTodo(db, tom, { todoId, assigneeIds: [author.userId] }),
    );
    expect(refusal).toMatchObject({
      message: expect.stringContaining("vient de changer") as string,
    });
    expect(await assignees(todoId)).toEqual([lea.userId]);
  });
});

describe("an account deactivated at the same moment", () => {
  it("is not given a task, new or not", async () => {
    const todoId = await task(tom);
    for (const give of [
      () => updateTodo(db, tom, { todoId, assigneeIds: [lea.userId] }),
      () => task(lea),
    ]) {
      const refusal = await during(
        (tx) => setActive(tx, author, { userId: lea.userId, active: false }),
        give,
      );
      expect(refusal).toMatchObject({
        message: expect.stringContaining("responsable actif") as string,
      });
      await setActive(db, author, { userId: lea.userId, active: true });
    }
    expect(await assignees(todoId)).toEqual([tom.userId]);
  });

  it("releases the task which was just given", async () => {
    const todoId = await task(tom);
    const refusal = await during(
      (tx) => updateTodo(tx, tom, { todoId, assigneeIds: [lea.userId] }),
      () => setActive(db, author, { userId: lea.userId, active: false }),
    );
    expect(refusal).toBeNull();
    expect(await assignees(todoId)).toEqual([author.userId]);
  });
});

it("everything at once: nothing is blocked, nobody has a task without being a member", async () => {
  for (let round = 0; round < 8; round += 1) {
    const projectId = await project(lea, tom);
    const todos = [await task(lea, projectId), await task(lea, projectId), await task(lea)];
    const [a = "", b = "", c = ""] = todos;
    const results = await Promise.allSettled([
      updateTodo(db, tom, { todoId: a, assigneeIds: [lea.userId, tom.userId] }),
      updateTodo(db, author, { todoId: b, projectId: null }),
      updateTodo(db, tom, { todoId: c, projectId }),
      createTodo(db, tom, { title: "Fictive", projectId, assigneeIds: [lea.userId] }),
      removeProjectMember(db, author, { projectId, userId: lea.userId }),
      reorderMyTodos(db, lea, { todoIds: [c, b, a] }),
      setActive(db, author, { userId: lea.userId, active: false }),
    ]);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(DomainError);
    }
    expect(
      await db.todoAssignee.count({ where: { userId: lea.userId, removedAt: null } }),
      `round ${String(round)}`,
    ).toBe(0);
    const held = await db.todoAssignee.findMany({
      where: { removedAt: null, todo: { projectId } },
      select: { userId: true },
    });
    for (const { userId } of held) expect([author.userId, tom.userId]).toContain(userId);
    await setActive(db, author, { userId: lea.userId, active: true });
    await db.todo.updateMany({ data: { archivedAt: new Date() } });
    await db.todoAssignee.updateMany({ data: { removedAt: new Date() } });
  }
});

describe("a task which has just become private", () => {
  const ways: [string, (todoId: string) => Promise<unknown>][] = [
    ["updated", (todoId) => updateTodo(db, tom, { todoId, title: "Vue par Tom" })],
    ["completed", (todoId) => setTodoCompleted(db, tom, { todoId, completed: true })],
    ["commented", (todoId) => commentTodo(db, tom, { todoId, body: "Vu." })],
    ["archived", (todoId) => archiveTodo(db, tom, { todoId })],
  ];
  it.each(ways)("cannot be %s by somebody else", async (_, change) => {
    const todoId = await task(lea);
    const refusal = await during(
      (tx) => updateTodo(tx, author, { todoId, assigneeIds: [author.userId] }),
      () => change(todoId),
    );
    expect(refusal).toMatchObject({ code: "NOT_FOUND", message: "Tâche introuvable." });
    expect(await db.todo.findUniqueOrThrow({ where: { id: todoId } })).toMatchObject({
      title: "Tâche fictive",
      completedAt: null,
      archivedAt: null,
    });
    expect(await db.todoComment.count({ where: { todoId } })).toBe(0);
  });

  it("cannot be restored by somebody else", async () => {
    const todoId = await task(lea);
    await archiveTodo(db, author, { todoId });
    const refusal = await during(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM todos WHERE id = ${todoId} FOR UPDATE`;
        await tx.todoAssignee.updateMany({ where: { todoId }, data: { removedAt: new Date() } });
      },
      () => restoreTodo(db, tom, { todoId }),
    );
    expect(refusal).toMatchObject({ code: "NOT_FOUND", message: "Tâche introuvable." });
  });
});

it("an account being deactivated is not added to a project", async () => {
  const projectId = await project();
  const refusal = await during(
    (tx) => setActive(tx, author, { userId: lea.userId, active: false }),
    () => addProjectMember(db, author, { projectId, userId: lea.userId }),
  );
  expect(refusal).toBeInstanceOf(DomainError);
});

describe("the levels taken in the same order by everybody", () => {
  /**
   * `held` is locked first, then `change` starts and waits for it, then `next`
   * is locked: a deadlock if `change` already holds it.
   */
  async function crossing(held: Lock, next: Lock, change: () => Promise<unknown>) {
    let result: Promise<unknown> = Promise.resolve();
    await db.$transaction(async (tx) => {
      await held(tx);
      result = change().then(
        () => null,
        (error: unknown) => error,
      );
      await vi.waitFor(async () => {
        expect(await isWaiting()).toBe(true);
      });
      await next(tx);
    });
    return result;
  }
  type Lock = (tx: Tx) => Promise<unknown>;
  const lockTodo =
    (id: string): Lock =>
    (tx) =>
      tx.$queryRaw`SELECT id FROM todos WHERE id = ${id} FOR UPDATE`;

  it("an account reactivated: the account, then its tasks", async () => {
    const { id: todoId } = await createTodo(db, lea, { title: "Tâche fictive" });
    await setActive(db, author, { userId: lea.userId, active: false });
    expect(await assignees(todoId)).toEqual([]);
    const refusal = await crossing(
      (tx) => tx.$queryRaw`SELECT id FROM users WHERE id = ${lea.userId} FOR SHARE`,
      lockTodo(todoId),
      () => setActive(db, author, { userId: lea.userId, active: true }),
    );
    expect(refusal).toBeNull();
    expect(await assignees(todoId)).toEqual([lea.userId]);
  });

  it("a person purged: her tasks, by id", async () => {
    const person = await makePerson(db);
    // Written in the other order, so that the order of the table does not decide.
    for (const id of ["zz-purge", "aa-purge"]) {
      await db.todo.create({
        data: { id, title: "Tâche fictive", ownerId: author.userId, personId: person.id },
      });
    }
    const refusal = await crossing(lockTodo("aa-purge"), lockTodo("zz-purge"), () =>
      db.$transaction((tx) => detachTodosFromPerson(tx, person.id)),
    );
    expect(refusal).toBeNull();
    expect(await db.todo.count({ where: { personId: person.id } })).toBe(0);
  });
});
