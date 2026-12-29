import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";
import { toParisDay } from "@/lib/dates";
import { projectHref } from "@/lib/todayAddresses";
import { isoDay, PROJECT_COLOR_DOT } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { DomainError } from "@/server/errors";
import { getProject, listResponsibles } from "@/server/services/todos";
import { AddTodoButton } from "../../AddTodo";
import { TodoList } from "../../TodoList";
import { ProjectAdmin } from "./ProjectAdmin";

export const metadata: Metadata = { title: "Projet" };
export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * A project, open to every responsible: its tasks « À faire » and « Fait », a
 * filter by member, its members (add, remove, role) and the archiving.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const actor = await requirePageAccess("todo.read");
  const { id } = await params;
  const rawMember = (await searchParams).membre;
  const member = typeof rawMember === "string" ? rawMember : null;
  const db = getDb();
  let data: Awaited<ReturnType<typeof getProject>>;
  try {
    data = await getProject(db, actor, id);
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const { project, todos } = data;
  const responsibles = project.canManage ? await listResponsibles(db, actor) : [];
  const shown = member ? todos.filter((t) => t.assignees.some((a) => a.id === member)) : todos;
  const today = isoDay(toParisDay());
  const filters = [{ userId: null, name: "Tout le monde" }, ...project.members];
  return (
    <div className="flex flex-col gap-6">
      <BackLink href="/projets">Projets</BackLink>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="flex items-center gap-3 text-title text-ink sm:text-display">
            <span
              aria-hidden="true"
              className={cn("size-3.5 shrink-0 rounded-pill", PROJECT_COLOR_DOT[project.color])}
            />
            {project.name}
            {project.archivedAt && (
              <span className="text-body font-normal text-muted">(archivé)</span>
            )}
          </h1>
          {project.description && <p className="text-body text-ink-2">{project.description}</p>}
          <p className="text-small text-muted tabular-nums">
            {project.done} tâche{project.done > 1 ? "s" : ""} sur {project.total}
          </p>
        </div>
        <AddTodoButton />
      </div>

      <nav aria-label="Filtrer par membre" className="flex flex-wrap gap-2">
        {filters.map((m) => {
          const active = m.userId === member;
          return (
            <Link
              key={m.userId ?? "all"}
              href={
                m.userId ? projectHref(project.id, { membre: m.userId }) : projectHref(project.id)
              }
              aria-current={active ? "true" : undefined}
              className={filterClasses(active)}
            >
              <SteadyLabel>{m.userId === actor.userId ? "Moi" : m.name}</SteadyLabel>
            </Link>
          );
        })}
      </nav>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <section
            aria-labelledby="project-todo"
            className="rounded-card bg-surface p-4 card-edge sm:p-6"
          >
            <h2 id="project-todo" className="mb-3 text-section text-ink">
              À faire
            </h2>
            <TodoList
              open={shown.filter((t) => t.completedAt === null)}
              today={today}
              actorId={actor.userId}
              layout="flat"
              headingLevel={3}
              emptyLabel="Rien à faire pour l'instant."
            />
          </section>
          <section
            aria-labelledby="project-done"
            className="rounded-card bg-surface p-4 card-edge sm:p-6"
          >
            <h2 id="project-done" className="mb-3 text-section text-ink">
              Fait
            </h2>
            <TodoList
              open={shown.filter((t) => t.completedAt !== null)}
              today={today}
              actorId={actor.userId}
              layout="flat"
              headingLevel={3}
              emptyLabel="Aucune tâche terminée."
            />
          </section>
        </div>
        <ProjectAdmin project={project} actorId={actor.userId} responsibles={responsibles} />
      </div>
    </div>
  );
}
