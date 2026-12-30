import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ListTodo } from "lucide-react";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDayWithWeekday, toParisDay } from "@/lib/dates";
import { correctionsQuery, periodRedirect, type Query } from "@/lib/todayAddresses";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { canSeeAlerts, parseAlertFilters } from "@/server/services/alerts";
import { comingUp, todayLines } from "@/server/services/today";
import { listMyTodos, listRestorableTodos } from "@/server/services/todos";
import { AddTodoButton } from "./AddTodo";
import { ComingUp } from "./ComingUp";
import { RestoreList } from "./RestoreList";
import { CorrectionsView, ToCorrect } from "./ToCorrect";
import { TodoList } from "./TodoList";

export const metadata: Metadata = { title: "Aujourd'hui" };
export const dynamic = "force-dynamic";

/**
 * « Ma liste », first page of the app: my tasks by due day, what there is to
 * correct, then what is coming. `?voir=corriger` shows the corrections alone, with their filters.
 * The bell holds the reminders. A former address with a period leads to /chiffres.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  const query = await searchParams;
  const figures = periodRedirect(query);
  if (figures) redirect(figures);

  const correcting = [query.voir].flat()[0] === "corriger";
  const day = toParisDay();
  const today = await todayLines(getDb(), actor, day);
  return (
    <>
      <PageHeader
        title="Aujourd'hui"
        overline={formatDayWithWeekday(new Date())}
        actions={<AddTodoButton />}
      />
      {correcting ? (
        <section aria-labelledby="to-correct" className="flex max-w-5xl flex-col gap-4">
          <BackLink href="/">Ma liste</BackLink>
          <h2 id="to-correct" className="text-section text-ink">
            À corriger
          </h2>
          {await CorrectionsView({
            actor,
            day,
            today,
            filters: parseAlertFilters(correctionsQuery(query)),
          })}
        </section>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-6 lg:col-span-2">
            {await MyTodos({ actor })}
            {canSeeAlerts(actor) &&
              (await ToCorrect({
                actor,
                day,
                today,
                quiet: today.counts.overdue + today.counts.today === 0,
              }))}
          </div>
          <ComingUp items={await comingUp(getDb(), actor, day, today.context)} today={day} />
        </div>
      )}
    </>
  );
}

/** Every task of mine, by due day, the done ones folded, then the deleted ones. */
async function MyTodos({ actor }: { actor: Actor }) {
  const db = getDb();
  const [list, restorable] = await Promise.all([
    listMyTodos(db, actor),
    listRestorableTodos(db, actor),
  ]);
  return (
    <>
      {list.open.length === 0 && list.done.length === 0 ? (
        <EmptyState
          icon={<ListTodo />}
          title="Ta liste est vide"
          description="Touche « Ajouter » pour noter une chose à faire, pour toi ou pour un autre responsable."
        />
      ) : (
        <div className="rounded-card bg-surface p-4 card-edge sm:p-6">
          <TodoList
            open={list.open}
            done={list.done}
            today={isoDay(toParisDay())}
            actorId={actor.userId}
            emptyLabel="Rien à faire pour l'instant."
          />
        </div>
      )}
      {restorable.length > 0 && <RestoreList todos={restorable} />}
    </>
  );
}
