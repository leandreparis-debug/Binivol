import { cache } from "react";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listProjects, listResponsibles } from "@/server/services/todos";

/** Choices of the quick-add field and of the task panel, read once per request. */
export const todoOptions = cache(async () => {
  const actor = await requirePageAccess("todo.read");
  const db = getDb();
  const [responsibles, projects] = await Promise.all([
    listResponsibles(db, actor),
    listProjects(db, actor),
  ]);
  return {
    actorId: actor.userId,
    responsibles,
    // Mine first, then the others (`mine` splits the lists and the « #projet » tag).
    projects: [...projects.mine, ...projects.others].map((p) => ({
      id: p.id,
      name: p.name,
      mine: p.isMember,
      memberIds: p.members.map((m) => m.userId),
    })),
  };
});
