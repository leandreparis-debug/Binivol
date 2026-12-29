"use client";

import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Chip } from "@/components/ui/Chip";
import { Toast } from "@/components/ui/Toast";
import type { FollowUpKind } from "@/generated/prisma/enums";
import { formatDayInWords } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { PointDialog } from "./PointDialog";

export interface PointRow {
  id: string;
  personId: string;
  ref: string;
  name: string;
  kind: FollowUpKind;
  scheduledAt: Date;
  /** Who follows her: a name, « toi », or nobody. */
  owner: string | null;
  phone: string | null;
  email: string | null;
  /** Her earliest other open point (old data). */
  otherOpenAt: Date | null;
}

export const nameLinkClasses =
  "inline-flex min-h-11 items-center rounded-inner text-body font-semibold wrap-anywhere text-ink underline-offset-4 focus-ring hover:underline";

function PointDate({ date, today }: { date: Date; today: Date }) {
  const words = formatDayInWords(date, today, { weekday: true });
  const late = date < today;
  return (
    <Chip tone={late ? "danger" : "neutral"} className="h-auto min-h-7 py-1 whitespace-normal">
      {late
        ? `En retard, prévu le ${formatDayInWords(date, today)}`
        : date.getTime() === today.getTime()
          ? "Aujourd'hui"
          : `${words.charAt(0).toUpperCase()}${words.slice(1)}`}
    </Chip>
  );
}

/** « Points à faire »: one line per open point, with « Faire ». */
export function PointList({
  title,
  points,
  today,
  mine,
  mineHref,
}: {
  title: string;
  points: PointRow[];
  today: Date;
  /** Only the points of the people I follow. */
  mine: boolean;
  /** Where « Seulement avec moi » leads: on, or off again. */
  mineHref: string;
}) {
  const titleId = useId();
  // Here, not in the line: the line goes away once the point is done.
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
  }, []);
  return (
    <Card
      role="region"
      aria-labelledby={titleId}
      data-focus-after=""
      tabIndex={-1}
      className="focus-ring"
    >
      <CardHeader className="mb-2 items-center">
        <CardTitle id={titleId}>{title}</CardTitle>
        <Link
          href={mineHref}
          scroll={false}
          aria-current={mine ? "page" : undefined}
          className={filterClasses(mine)}
        >
          <SteadyLabel>Seulement avec moi</SteadyLabel>
        </Link>
      </CardHeader>
      {points.length === 0 ? (
        <p className="py-2 text-body text-ink">Tous les points sont faits.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {points.map((point) => (
            <li key={point.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <Link href={personHref(point.ref, "suivi")} className={nameLinkClasses}>
                  {point.name}
                </Link>
                <p className="mb-1 text-small text-ink">
                  {FOLLOW_UP_KIND_LABELS[point.kind]}
                  {point.owner && `, avec ${point.owner}`}
                </p>
                <PointDate date={point.scheduledAt} today={today} />
              </div>
              <PointDialog point={point} today={today} onSaved={setMessage} />
            </li>
          ))}
        </ul>
      )}
      {message && <Toast key={message} message={message} onClose={closeMessage} />}
    </Card>
  );
}
