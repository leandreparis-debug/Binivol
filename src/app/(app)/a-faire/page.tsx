import type { Metadata } from "next";
import Link from "next/link";
import { ListTodo } from "lucide-react";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listMyProjects, listMyTodos, listRestorableTodos } from "@/server/services/todos";
import { RestoreList } from "./RestoreList";
import { TodoList } from "./TodoList";
import { TodoQuickAdd } from "./TodoQuickAdd";

export const metadata: Metadata = { title: "Ma liste" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * « Ma liste »: everything assigned to me, projects included, grouped by due
 * day (En retard, Aujourd'hui, Cette semaine, Plus tard, Sans date), then the
 * tasks done in the last 30 days, folded. Filter by project.
 */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("todo.read");
  const raw = (await searchParams).projet;
  const projectId = typeof raw === "string" ? raw : null;
  const db = getDb();
  const [projects, list, restorable] = await Promise.all([
    listMyProjects(db, actor),
    listMyTodos(db, actor, { projectId }),
    listRestorableTodos(db, actor),
  ]);
  const today = isoDay(toParisDay());
  const filters = [{ id: null, name: "Tout" }, ...projects.active];
  return (
    <>
      <PageHeader title="Aujourd'hui" />
      <div className="flex flex-col gap-6">
        <TodoQuickAdd />
        {projects.active.length > 0 && (
          <nav aria-label="Filtrer par projet" className="flex flex-wrap gap-2">
            {filters.map((p) => {
              const active = p.id === projectId;
              return (
                <Link
                  key={p.id ?? "all"}
                  href={p.id ? `/a-faire?projet=${p.id}` : "/a-faire"}
                  aria-current={active ? "true" : undefined}
                  className={filterClasses(active)}
                >
                  <SteadyLabel>{p.name}</SteadyLabel>
                </Link>
              );
            })}
          </nav>
        )}
        {list.open.length === 0 && list.done.length === 0 ? (
          <EmptyState
            icon={<ListTodo />}
            title={projectId ? "Rien à faire dans ce projet" : "Ta liste est vide"}
            description="Tape une tâche dans le champ ci-dessus, puis Entrée. « demain », « lundi » ou « 12/11 » posent une échéance, « @Prénom » la confie, « #projet » la range."
          />
        ) : (
          <div className="rounded-card bg-surface p-4 card-edge sm:p-6">
            <TodoList open={list.open} done={list.done} today={today} actorId={actor.userId} />
          </div>
        )}
        {restorable.length > 0 && <RestoreList todos={restorable} />}
      </div>
    </>
  );
}
