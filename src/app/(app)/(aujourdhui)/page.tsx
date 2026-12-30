import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { TodayBadge } from "@/components/layout/TodayBadge";
import { formatDayWithWeekday } from "@/lib/dates";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { correctionsQuery, listView, type Query } from "@/lib/todayAddresses";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { canSeeAlerts, parseAlertFilters } from "@/server/services/alerts";
import { comingUp, todayCorrections } from "@/server/services/today";
import { myTodoLists } from "@/server/services/todos";
import { AddTodoButton } from "./AddTodo";
import { ComingUp } from "./ComingUp";
import { RestoreList } from "./RestoreList";
import { CorrectionsView, ToCorrect } from "./ToCorrect";
import { todayForRequest } from "./today";
import { TodayCards } from "./TodayCards";
import { TodayList } from "./TodayList";
import { TodoList } from "./TodoList";

export const metadata: Metadata = { title: "Aujourd'hui" };
export const dynamic = "force-dynamic";

/**
 * « Ma liste », first page of the app: four counters, what there is to do by day
 * with the button that does it, what there is to correct and what is coming, then
 * what has no day soon, folded. `?voir=` shows one counter alone; `?voir=corriger`,
 * the corrections with their filters. The bell holds the reminders. A former
 * address with a period leads to /chiffres.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  const query = await searchParams;
  const figures = OLD_ADDRESSES["/"](query);
  if (figures) redirect(figures);
  const view = listView(query);
  const withAlerts = canSeeAlerts(actor);
  if (view === "corrections" && !withAlerts) forbidden();

  const db = getDb();
  const filters = parseAlertFilters(view === "corrections" ? correctionsQuery(query) : {});
  const [{ lines, counts, context, day, at }, todos] = await Promise.all([
    todayForRequest(),
    myTodoLists(db, actor),
  ]);
  const today = isoDay(day);
  // Once for the card and for the list: they say the same number.
  const [corrections, coming] = await Promise.all([
    withAlerts ? todayCorrections(db, actor, lines, filters, day, context) : null,
    view === null ? comingUp(db, actor, day, context) : [],
  ]);
  // A task is either a line or folded below, never both nor neither.
  const inLines = new Set(
    lines.flatMap(({ action }) => (action.type === "todo" ? [action.todoId] : [])),
  );
  const later = todos.open.filter((todo) => !inLines.has(todo.id));
  // Nothing waits for today: the corrections are the counter of their card only.
  const calm = counts.overdue + counts.today === 0;

  return (
    <>
      <TodayBadge count={counts.overdue} at={at} />
      <PageHeader
        title="Aujourd'hui"
        overline={formatDayWithWeekday(new Date())}
        actions={<AddTodoButton />}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3 lg:grid-rows-[auto_1fr]">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <TodayCards
            counts={counts}
            corrections={corrections?.mine ?? null}
            view={view}
            today={today}
          />
          {view !== "corrections" && (
            <TodayList
              lines={lines}
              view={view}
              all={[query.tout].flat()[0] === "1"}
              today={today}
              withoutFunction={actor.profiles.size === 0}
            />
          )}
          {view === null && corrections && !calm && (
            <ToCorrect corrections={corrections} today={today} />
          )}
        </div>
        {view === null && (
          <>
            {/* On a phone, before the folded blocks. */}
            <div className="min-w-0 lg:row-span-2">
              <ComingUp items={coming} today={day} />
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
        {view === "corrections" && corrections && (
          <section
            aria-labelledby="to-correct"
            className="flex max-w-5xl min-w-0 flex-col gap-4 lg:col-span-3"
          >
            <BackLink href="/">Ma liste</BackLink>
            <h2 id="to-correct" className="text-section text-ink">
              À corriger
            </h2>
            <CorrectionsView corrections={corrections} filters={filters} today={today} />
          </section>
        )}
      </div>
    </>
  );
}
