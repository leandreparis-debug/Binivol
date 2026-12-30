"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/StatusDot";
import { Toast } from "@/components/ui/Toast";
import { alertKey } from "@/lib/status";
import { ALERT_PRIORITY_LABELS } from "@/server/alerts/rules";
import type { CorrectionGroup, CorrectionRow } from "@/server/today";
import { setYearlyCheckAction } from "../benevoles/[ref]/followUpActions";
import { NivolDialog } from "../benevoles/[ref]/PersonActions";
import { B3SeenButton } from "../benevoles/[ref]/YearlyChecks";
import { useRowDialog } from "../benevoles/suivi/useRowDialog";
import { rowTitleClasses } from "./rowTitle";

/** Rows of a group before « Voir les 12 autres ». */
const SHOWN = 50;

/** `useRowDialog` follows a row by its id. */
const withId = (row: CorrectionRow) => ({ ...row, id: row.key });

/**
 * The groups of « À corriger », one row per thing to correct, each with its
 * button: an address, the form of the NIVOL, opened here, or « B3 vu », saved at once.
 */
export function Corrections({
  groups,
  today,
  open = false,
  empty,
}: {
  groups: CorrectionGroup[];
  /** `AAAA-MM-JJ`. */
  today: string;
  /** Unfolded at first: a rule or a person was asked for. */
  open?: boolean;
  /** Shown without any group. In here, so that the last message is not lost. */
  empty: React.ReactNode;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
  }, []);
  const year = Number(today.slice(0, 4));
  /** The last B3 ticked, to take back if it was a mistake. */
  const [seen, setSeen] = useState<{ personId: string; subject: string } | null>(null);
  const closeSeen = useCallback(() => {
    setSeen(null);
  }, []);
  const undo = useFormAction<null>();
  // Outside the rows: the row goes away once it is corrected.
  const { block, row, ...dialog } = useRowDialog(groups.flatMap((g) => g.rows.map(withId)));
  const control = row && {
    open: dialog.open,
    onOpenChange: dialog.setOpen,
    onCloseAutoFocus: dialog.onCloseAutoFocus,
    onSaved: () => {
      dialog.closeSaved(row.id);
      setMessage(`NIVOL de ${row.subject} corrigé`);
    },
  };
  return (
    <div
      ref={block}
      role="group"
      aria-label="Fiches à corriger"
      tabIndex={-1}
      data-focus-after=""
      className="rounded-inner focus-ring"
    >
      <FormMessage feedback={undo.feedback} />
      {groups.length === 0 ? (
        empty
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {groups.map((group) => (
            <Group
              key={group.code}
              group={group}
              open={open}
              onOpenRow={(opened, button) => {
                dialog.openRow(withId(opened), button);
              }}
              year={year}
              onSeen={setSeen}
            />
          ))}
        </div>
      )}
      {row?.personId && control && row.action.type === "nivol" && (
        <NivolDialog
          key={row.id}
          person={{ id: row.personId, nivol: row.action.nivol }}
          name={row.subject}
          control={control}
        />
      )}
      {message && <Toast key={message} message={message} onClose={closeMessage} />}
      {seen && (
        <Toast
          key={seen.personId}
          message={`B3 de ${seen.subject} noté comme vu`}
          actionLabel="Annuler"
          onAction={() => {
            undo.run(() =>
              setYearlyCheckAction({ personId: seen.personId, kind: "B3", year, checked: false }),
            );
          }}
          onClose={closeSeen}
        />
      )}
    </div>
  );
}

function Group({
  group: { label, priority, rows },
  open,
  year,
  onOpenRow,
  onSeen,
}: {
  group: CorrectionGroup;
  open: boolean;
  year: number;
  onSeen: (seen: { personId: string; subject: string }) => void;
  onOpenRow: (row: CorrectionRow, button: HTMLButtonElement) => void;
}) {
  const [all, setAll] = useState(false);
  const firstOfRest = useRef<HTMLAnchorElement>(null);
  // « Voir les 12 autres » goes away with the click: the focus goes on from there.
  useEffect(() => {
    if (all) firstOfRest.current?.focus();
  }, [all]);
  const rest = rows.length - SHOWN;
  return (
    <details open={open} className="group/fold">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 rounded-inner py-2 focus-ring [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold text-ink">{label}</span>
          <StatusDot
            status={alertKey(priority)}
            label={`Priorité ${ALERT_PRIORITY_LABELS[priority].toLowerCase()}`}
          />
        </span>
        <span className="text-section text-ink tabular-nums">{rows.length}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 group-open/fold:rotate-180 motion-safe:transition-transform"
        />
      </summary>
      <ul className="flex flex-col divide-y divide-line pb-3">
        {(all ? rows : rows.slice(0, SHOWN)).map((row, i) => (
          <li key={row.key} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Link
                ref={i === SHOWN ? firstOfRest : undefined}
                href={row.href}
                className={rowTitleClasses}
              >
                {row.subject}
              </Link>
              <p className="text-small wrap-anywhere text-ink">{row.message}</p>
            </div>
            <RowButton row={row} year={year} onOpenRow={onOpenRow} onSeen={onSeen} />
          </li>
        ))}
      </ul>
      {!all && rest > 0 && (
        <Button
          variant="soft"
          size="sm"
          className="mb-3"
          onClick={() => {
            setAll(true);
          }}
        >
          {rest === 1 ? "Voir l'autre" : `Voir les ${String(rest)} autres`}
        </Button>
      )}
    </details>
  );
}

function RowButton({
  row,
  year,
  onOpenRow,
  onSeen,
}: {
  row: CorrectionRow;
  year: number;
  onSeen: (seen: { personId: string; subject: string }) => void;
  onOpenRow: (row: CorrectionRow, button: HTMLButtonElement) => void;
}) {
  const { action, subject, personId } = row;
  // With what is wrong: the same person can have several rows.
  const name = `${action.label}, ${subject}, ${row.message.replace(/\.$/, "")}`;
  if (action.type === "link") {
    return (
      <Button asChild variant="soft" size="sm">
        <Link href={action.href} aria-label={name}>
          {action.label}
        </Link>
      </Button>
    );
  }
  if (action.type === "b3") {
    return (
      personId && (
        <B3SeenButton
          personId={personId}
          year={year}
          name={name}
          variant="soft"
          onSeen={() => {
            onSeen({ personId, subject });
          }}
        />
      )
    );
  }
  return (
    <Button
      variant="soft"
      size="sm"
      aria-haspopup="dialog"
      aria-label={name}
      onClick={(event) => {
        onOpenRow(row, event.currentTarget);
      }}
    >
      {action.label}
    </Button>
  );
}
