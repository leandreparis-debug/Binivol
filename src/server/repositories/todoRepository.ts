import type { Prisma } from "@/generated/prisma/client";
import type { DbOrTx } from "../db";

/**
 * Read access to the « À faire » tables (step 16). The service decides who
 * may see what; these queries only shape the rows. Archived rows are left
 * out unless asked.
 */

export const todoSelect = {
  id: true,
  title: true,
  note: true,
  dueDate: true,
  personId: true,
  completedAt: true,
  completedById: true,
  archivedAt: true,
  createdAt: true,
  ownerId: true,
  owner: { select: { id: true, name: true } },
  project: { select: { id: true, name: true, color: true, archivedAt: true } },
  assignees: {
    where: { removedAt: null },
    orderBy: [{ assignedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      userId: true,
      position: true,
      assignedById: true,
      user: { select: { id: true, name: true } },
    },
  },
  _count: { select: { comments: { where: { archivedAt: null } } } },
} satisfies Prisma.TodoSelect;

export type TodoRow = Prisma.TodoGetPayload<{ select: typeof todoSelect }>;

export const projectSelect = {
  id: true,
  name: true,
  description: true,
  color: true,
  archivedAt: true,
  createdAt: true,
  members: {
    where: { removedAt: null },
    orderBy: { addedAt: "asc" },
    select: { id: true, userId: true, role: true, addedAt: true, user: { select: { name: true } } },
  },
} satisfies Prisma.TodoProjectSelect;

export type ProjectRow = Prisma.TodoProjectGetPayload<{ select: typeof projectSelect }>;

/** The id last: two tasks of the same day and instant never swap from one read to the next. */
const OWN_ORDER = [
  { dueDate: { sort: "asc", nulls: "last" } },
  { createdAt: "desc" },
  { id: "asc" },
] satisfies Prisma.TodoOrderByWithRelationInput[];

export function todoRepository(db: DbOrTx) {
  return {
    /** Tasks in the user's own list (active assignment), open, then done since `doneSince`. */
    async assignedTo(
      userId: string,
      options: { doneSince: Date; projectId?: string | null },
    ): Promise<TodoRow[]> {
      return db.todo.findMany({
        where: {
          archivedAt: null,
          assignees: { some: { userId, removedAt: null } },
          ...(options.projectId ? { projectId: options.projectId } : {}),
          OR: [{ completedAt: null }, { completedAt: { gte: options.doneSince } }],
        },
        orderBy: OWN_ORDER,
        select: todoSelect,
      });
    },

    /** `assignedTo` and `archivedOwnedSince` in one read. */
    async ownLists(userId: string, since: Date): Promise<TodoRow[]> {
      return db.todo.findMany({
        where: {
          OR: [
            {
              archivedAt: null,
              assignees: { some: { userId, removedAt: null } },
              OR: [{ completedAt: null }, { completedAt: { gte: since } }],
            },
            { ownerId: userId, archivedAt: { gte: since } },
          ],
        },
        orderBy: OWN_ORDER,
        select: todoSelect,
      });
    },

    /**
     * Open tasks of the user's own list up to a day, in her order, with just
     * what a line of « Aujourd'hui » shows. An archived person is not named.
     */
    async dueIn(userId: string, until: Date) {
      return db.$queryRaw<
        {
          id: string;
          title: string;
          dueDate: Date;
          position: number;
          assignedById: string | null;
          assignedBy: string | null;
          project: string | null;
          person: string | null;
        }[]
      >`
        SELECT t.id, t.title, t.due_date AS "dueDate", a.position,
          a.assigned_by_id AS "assignedById", u.name AS "assignedBy", pr.name AS project,
          p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS person
        FROM todo_assignees a
        JOIN todos t ON t.id = a.todo_id
        LEFT JOIN users u ON u.id = a.assigned_by_id
        LEFT JOIN todo_projects pr ON pr.id = t.project_id
        LEFT JOIN persons p ON p.id = t.person_id AND p.archived_at IS NULL
        WHERE a.user_id = ${userId} AND a.removed_at IS NULL AND t.archived_at IS NULL
          AND t.completed_at IS NULL AND t.due_date <= ${until}::date
        ORDER BY a.position, t.due_date, t.created_at DESC, t.id`;
    },

    /** Those of these tasks that are open, or done since `doneSince`. */
    async confided(ids: readonly string[], doneSince: Date): Promise<TodoRow[]> {
      return db.todo.findMany({
        where: {
          id: { in: [...ids] },
          OR: [{ completedAt: null }, { completedAt: { gte: doneSince } }],
        },
        orderBy: [{ completedAt: { sort: "asc", nulls: "first" } }, { dueDate: "asc" }],
        select: todoSelect,
      });
    },

    /** Tasks of these ids, in no particular order. */
    async byIds(ids: readonly string[]): Promise<TodoRow[]> {
      if (ids.length === 0) return [];
      return db.todo.findMany({ where: { id: { in: [...ids] } }, select: todoSelect });
    },

    /** One task with its comments. */
    async withComments(id: string) {
      return db.todo.findUnique({
        where: { id },
        select: {
          ...todoSelect,
          comments: {
            where: { archivedAt: null },
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              body: true,
              createdAt: true,
              author: { select: { id: true, name: true } },
            },
          },
        },
      });
    },

    /** Archived tasks the user manages, still restorable (since `since`). */
    async archivedOwnedSince(userId: string, since: Date): Promise<TodoRow[]> {
      return db.todo.findMany({
        where: { ownerId: userId, archivedAt: { gte: since } },
        orderBy: { archivedAt: "desc" },
        select: todoSelect,
      });
    },

    /** Every active project, or those archived since a day. */
    async projects(options: { archivedSince?: Date } = {}): Promise<ProjectRow[]> {
      return db.todoProject.findMany({
        where: { archivedAt: options.archivedSince ? { gte: options.archivedSince } : null },
        orderBy: { name: "asc" },
        select: projectSelect,
      });
    },

    async project(id: string): Promise<ProjectRow | null> {
      return db.todoProject.findUnique({ where: { id }, select: projectSelect });
    },

    /** Done / total of the non-archived tasks of each project. */
    async progress(
      projectIds: readonly string[],
    ): Promise<Map<string, { done: number; total: number }>> {
      const rows = await db.todo.groupBy({
        by: ["projectId"],
        where: { projectId: { in: [...projectIds] }, archivedAt: null },
        _count: { _all: true, completedAt: true },
      });
      return new Map(
        rows.map((r) => [r.projectId ?? "", { done: r._count.completedAt, total: r._count._all }]),
      );
    },

    /** Active responsibles (accounts that can sign in), for confiding and sharing. */
    async activeUsers(): Promise<{ id: string; name: string }[]> {
      return db.user.findMany({
        where: { active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
    },
  };
}
