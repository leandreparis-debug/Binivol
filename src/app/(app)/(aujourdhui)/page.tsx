import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDayWithWeekday, toParisDay } from "@/lib/dates";
import { alertKey } from "@/lib/status";
import {
  correctionsHref,
  correctionsQuery,
  listView,
  periodRedirect,
  type Query,
} from "@/lib/todayAddresses";
import { isoDay } from "@/lib/todos";
import { ALERT_PRIORITIES, ALERT_PRIORITY_LABELS } from "@/server/alerts/rules";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { alertsFor, canSeeAlerts, parseAlertFilters } from "@/server/services/alerts";
import { todayCorrections, todayLines } from "@/server/services/today";
import { myTodoLists } from "@/server/services/todos";
import { AddTodoButton } from "./AddTodo";
import { AlertList } from "./AlertList";
import { RestoreList } from "./RestoreList";
import { TodayCards } from "./TodayCards";
import { TodayList } from "./TodayList";
import { TodoList } from "./TodoList";

export const metadata: Metadata = { title: "Aujourd'hui" };
export const dynamic = "force-dynamic";

/**
 * « Ma liste », first page of the app: four counters, what there is to do by day
 * with the button that does it, then what has no day soon, folded. `?voir=` shows
 * one counter alone; `?voir=corriger`, the corrections with their filters. The
 * bell holds the reminders. A former address with a period leads to /chiffres.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  const query = await searchParams;
  const figures = periodRedirect(query);
  if (figures) redirect(figures);

  const db = getDb();
  const day = toParisDay();
  const today = isoDay(day);
  const view = listView(query);
  const [{ lines, counts, context }, todos] = await Promise.all([
    todayLines(db, actor, day),
    myTodoLists(db, actor),
  ]);
  const withAlerts = canSeeAlerts(actor);
  const filters = parseAlertFilters(correctionsQuery(query));
  const corrections = withAlerts
    ? (await todayCorrections(db, actor, lines, filters, day, context)).mine
    : null;
  // A task is either a line or folded below, never both nor neither.
  const inLines = new Set(
    lines.flatMap(({ action }) => (action.type === "todo" ? [action.todoId] : [])),
  );
  const later = todos.open.filter((todo) => !inLines.has(todo.id));

  return (
    <>
      <PageHeader
        title="Aujourd'hui"
        overline={formatDayWithWeekday(new Date())}
        actions={<AddTodoButton />}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3 lg:grid-rows-[auto_1fr]">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <TodayCards counts={counts} corrections={corrections} view={view} today={today} />
          {view !== "corrections" && (
            <TodayList
              lines={lines}
              view={view}
              all={[query.tout].flat()[0] === "1"}
              today={today}
              withoutFunction={actor.profiles.size === 0}
            />
          )}
        </div>
        {view === null && (
          <>
            <div className="flex min-w-0 flex-col gap-6 lg:row-span-2">
              {withAlerts && (await ToCorrect({ actor }))}
              {/* « À venir » (task 4): comingUp(db, actor, day, context) */}
            </div>
            <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
              <TodoList
                layout="folded"
                open={later}
                done={todos.done}
                today={today}
                actorId={actor.userId}
              />
              {todos.restorable.length > 0 && <RestoreList todos={todos.restorable} />}
            </div>
          </>
        )}
        {view === "corrections" && (
          <section
            aria-labelledby="to-correct"
            className="flex min-w-0 flex-col gap-4 lg:col-span-3"
          >
            <BackLink href="/">Ma liste</BackLink>
            <h2 id="to-correct" className="text-section text-ink">
              À corriger
            </h2>
            {await AlertList({ actor, filters })}
          </section>
        )}
      </div>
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
