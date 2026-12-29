import { cache } from "react";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listMyProjects, listResponsibles } from "@/server/services/todos";

/** Choices of the quick-add field and of the task panel, read once per request. */
export const todoOptions = cache(async () => {
  const actor = await requirePageAccess("todo.read");
  const db = getDb();
  const [responsibles, projects] = await Promise.all([
    listResponsibles(db, actor),
    listMyProjects(db, actor),
  ]);
  return {
    actorId: actor.userId,
    responsibles,
    projects: projects.active.map((p) => ({
      id: p.id,
      name: p.name,
      memberIds: p.members.map((m) => m.userId),
    })),
  };
});
