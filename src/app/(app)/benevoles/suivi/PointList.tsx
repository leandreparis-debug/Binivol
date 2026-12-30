"use client";

import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Toast } from "@/components/ui/Toast";
import type { FollowUpKind } from "@/generated/prisma/enums";
import { formatDayInWords } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { PointDialog, type PointDraft } from "./PointDialog";
import { useRowDialog } from "./useRowDialog";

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
  empty,
}: {
  title: string;
  points: PointRow[];
  today: Date;
  /** Said when there is no point: it depends on the filters. */
  empty: string;
}) {
  const titleId = useId();
  // Here, not in the line: the line goes away once the point is done.
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
  }, []);
  // Both outside the lines: a line may go away while its dialog is open.
  const { block, row, ...dialog } = useRowDialog(points);
  const [drafts, setDrafts] = useState<Record<string, PointDraft | undefined>>({});
  const keep = (id: string, draft: PointDraft | undefined) => {
    setDrafts((now) => ({ ...now, [id]: draft }));
  };
  return (
    <Card ref={block} role="region" aria-labelledby={titleId} tabIndex={-1} className="focus-ring">
      <CardTitle id={titleId} className="mb-2">
        {title}
      </CardTitle>
      {points.length === 0 ? (
        <p className="py-2 text-body text-ink">{empty}</p>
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
              <Button
                size="sm"
                aria-haspopup="dialog"
                aria-label={`Faire le point avec ${point.name}`}
                onClick={(event) => {
                  dialog.openRow(point, event.currentTarget);
                }}
              >
                Faire
              </Button>
            </li>
          ))}
        </ul>
      )}
      {row && (
        <PointDialog
          point={row}
          gone={dialog.gone}
          today={today}
          open={dialog.open}
          onOpenChange={dialog.setOpen}
          onCloseAutoFocus={dialog.onCloseAutoFocus}
          draft={drafts[row.id]}
          onDraft={(draft) => {
            keep(row.id, draft);
          }}
          onSaved={(text) => {
            keep(row.id, undefined);
            dialog.closeSaved(row.id);
            setMessage(text);
          }}
        />
      )}
      {message && <Toast key={message} message={message} onClose={closeMessage} />}
    </Card>
  );
}
