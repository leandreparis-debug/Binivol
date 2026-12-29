import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Bell, BellOff, ListChecks, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatCard } from "@/components/ui/StatCard";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDayWithWeekday } from "@/lib/dates";
import { alertKey } from "@/lib/status";
import { ALERT_PRIORITIES, ALERT_PRIORITY_LABELS } from "@/server/alerts/rules";
import { requireActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import { alertsFor, canSeeAlerts } from "@/server/services/alerts";
import { countUnreadNotifications, listNotifications } from "@/server/services/notifications";
import { urgentTodos } from "@/server/services/todos";
import { MyTodosCard } from "./MyTodosCard";

export const metadata: Metadata = { title: "Aujourd'hui" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Aujourd'hui, « En bref »: how many tasks, reminders and alerts wait for the
 * actor, then the first ones of each. The figures of the unit are on /chiffres:
 * a former address with their period (`?periode=`) leads there.
 */
export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireActor();
  const [period] = [(await searchParams).periode].flat();
  if (period !== undefined) redirect(`/chiffres?periode=${encodeURIComponent(period)}`);

  const db = getDb();
  const [todos, notifications, unread, alerts] = await Promise.all([
    urgentTodos(db, actor, { limit: 5 }),
    listNotifications(db, actor.userId, 5),
    countUnreadNotifications(db, actor.userId),
    canSeeAlerts(actor) ? alertsFor(db, actor, { scope: "mine" }) : null,
  ]);
  const figures = [
    {
      href: "/a-faire",
      label: "Tâches",
      value: todos.count,
      footer: "en retard ou du jour",
      icon: <ListChecks />,
      iconTone: "yellow",
    },
    {
      href: "/rappels",
      label: "Rappels",
      value: unread,
      footer: unread > 1 ? "non lus" : "non lu",
      icon: <Bell />,
      iconTone: "lilac",
    },
    ...(alerts
      ? ([
          {
            href: "/alertes",
            label: "Alertes pour toi",
            value: alerts.length,
            footer: "à traiter",
            icon: <TriangleAlert />,
            iconTone: "salmon",
          },
        ] as const)
      : []),
  ] as const;
  return (
    <>
      <PageHeader title="Aujourd'hui" overline={formatDayWithWeekday(new Date())} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <ul className="grid grid-cols-2 gap-3 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none">
            {figures.map(({ href, ...figure }, i) => (
              <li key={href} className="max-sm:last:odd:col-span-2">
                <Link href={href} className="block h-full hover-lift rounded-card focus-ring">
                  <StatCard
                    className="h-full"
                    variant={i === 0 ? "highlight" : "default"}
                    {...figure}
                  />
                </Link>
              </li>
            ))}
          </ul>
          <MyTodosCard items={todos.items} />
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Derniers rappels</CardTitle>
            </CardHeader>
            <CardContent>
              {notifications.length === 0 ? (
                <EmptyState
                  icon={<BellOff />}
                  title="Aucun rappel pour l'instant"
                  description="Les rappels d'échéances et de points de suivi arrivent chaque matin."
                />
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {notifications.map((n) => (
                    <li key={n.id} className="flex items-center justify-between gap-3 py-2">
                      <Link
                        href={n.href ?? "/rappels"}
                        className="inline-flex min-h-11 items-center text-body text-ink underline-offset-4 focus-ring hover:underline"
                      >
                        {n.title}
                      </Link>
                      <StatusDot status={n.read ? "notif-read" : "notif-unread"} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {alerts && (
            <Card>
              <CardHeader>
                <CardTitle as="h2">Alertes pour toi</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y divide-line">
                  {ALERT_PRIORITIES.map((p) => (
                    <li key={p} className="flex items-center justify-between gap-2 py-2">
                      <Link
                        href={`/alertes?priorite=${p}`}
                        className="inline-flex min-h-11 items-center text-body text-ink underline-offset-4 focus-ring hover:underline"
                      >
                        Priorité {ALERT_PRIORITY_LABELS[p].toLowerCase()}
                      </Link>
                      <span className="flex items-center gap-3">
                        <span className="text-body font-semibold text-ink tabular-nums">
                          {alerts.filter((a) => a.priority === p).length}
                        </span>
                        <StatusDot status={alertKey(p)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
