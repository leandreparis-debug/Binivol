import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, ListTodo } from "lucide-react";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDayWithWeekday, toParisDay } from "@/lib/dates";
import { alertKey } from "@/lib/status";
import {
  correctionsHref,
  correctionsQuery,
  periodRedirect,
  type Query,
} from "@/lib/todayAddresses";
import { isoDay } from "@/lib/todos";
import { ALERT_PRIORITIES, ALERT_PRIORITY_LABELS } from "@/server/alerts/rules";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { alertsFor, canSeeAlerts, parseAlertFilters } from "@/server/services/alerts";
import { listMyTodos, listRestorableTodos } from "@/server/services/todos";
import { AddTodoButton } from "./AddTodo";
import { AlertList } from "./AlertList";
import { RestoreList } from "./RestoreList";
import { TodoList } from "./TodoList";

export const metadata: Metadata = { title: "Aujourd'hui" };
export const dynamic = "force-dynamic";

/**
 * « Ma liste », first page of the app: my tasks by due day, then what there is
 * to correct. `?voir=corriger` shows the corrections alone, with their filters.
 * The bell holds the reminders. A former address with a period leads to /chiffres.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  const query = await searchParams;
  const figures = periodRedirect(query);
  if (figures) redirect(figures);

  const correcting = [query.voir].flat()[0] === "corriger";
  return (
    <>
      <PageHeader
        title="Aujourd'hui"
        overline={formatDayWithWeekday(new Date())}
        actions={<AddTodoButton />}
      />
      {correcting ? (
        <section aria-labelledby="to-correct" className="flex flex-col gap-4">
          <BackLink href="/">Ma liste</BackLink>
          <h2 id="to-correct" className="text-section text-ink">
            À corriger
          </h2>
          {await AlertList({ actor, filters: parseAlertFilters(correctionsQuery(query)) })}
        </section>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-6 lg:col-span-2">{await MyTodos({ actor })}</div>
          {canSeeAlerts(actor) && (await ToCorrect({ actor }))}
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

/** « À corriger » in short: how many alerts for me, by priority. */
async function ToCorrect({ actor }: { actor: Actor }) {
  const alerts = await alertsFor(getDb(), actor, { scope: "mine" });
  const filters = parseAlertFilters({});
  return (
    <Card role="region" aria-labelledby="to-correct">
      <CardHeader>
        <CardTitle as="h2" id="to-correct">
          À corriger
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {alerts.length === 0 ? (
          <p className="text-body text-ink">Rien pour toi en ce moment.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {ALERT_PRIORITIES.map((priority) => (
              <li key={priority} className="flex items-center justify-between gap-2 py-2">
                <Link
                  href={correctionsHref({ ...filters, priority })}
                  className="inline-flex min-h-11 items-center text-body text-ink underline-offset-4 focus-ring hover:underline"
                >
                  Priorité {ALERT_PRIORITY_LABELS[priority].toLowerCase()}
                </Link>
                <span className="flex items-center gap-3">
                  <span className="text-body font-semibold text-ink tabular-nums">
                    {alerts.filter((a) => a.priority === priority).length}
                  </span>
                  <StatusDot status={alertKey(priority)} />
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link
          href={correctionsHref({ ...filters, scope: alerts.length === 0 ? "all" : "mine" })}
          className="inline-flex min-h-11 items-center gap-2 self-start text-small font-medium text-ink underline-offset-4 focus-ring hover:underline"
        >
          {alerts.length === 0
            ? "Voir toutes les alertes"
            : alerts.length === 1
              ? "Voir l'alerte"
              : `Voir les ${alerts.length} alertes`}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </CardContent>
    </Card>
  );
}
