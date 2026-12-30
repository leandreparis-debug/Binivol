"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/StatusDot";
import { Toast } from "@/components/ui/Toast";
import { alertKey } from "@/lib/status";
import { ALERT_PRIORITY_LABELS } from "@/server/alerts/rules";
import type { CorrectionGroup, CorrectionRow } from "@/server/today";
import { B3Dialog } from "../benevoles/[ref]/FollowUpTools";
import { NivolDialog } from "../benevoles/[ref]/PersonActions";
import { useRowDialog } from "../benevoles/suivi/useRowDialog";
import { rowTitleClasses } from "./rowTitle";

/** Rows of a group before « Voir les 12 autres ». */
const SHOWN = 50;

/** `useRowDialog` follows a row by its id. */
const withId = (row: CorrectionRow) => ({ ...row, id: row.key });

/**
 * The groups of « À corriger », one row per thing to correct, each with its
 * button: an address, or the form of the NIVOL or of the B3, opened here.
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
  // Outside the rows: the row goes away once it is corrected.
  const { block, row, ...dialog } = useRowDialog(groups.flatMap((g) => g.rows.map(withId)));
  const control = row && {
    open: dialog.open,
    onOpenChange: dialog.setOpen,
    onCloseAutoFocus: dialog.onCloseAutoFocus,
    onSaved: () => {
      dialog.closeSaved(row.id);
      setMessage(
        row.action.type === "nivol"
          ? `NIVOL de ${row.subject} corrigé`
          : `B3 de ${row.subject} vérifié`,
      );
    },
  };
  return (
    <div
      ref={block}
      role="group"
      aria-label="Fiches à corriger"
      tabIndex={-1}
      className="rounded-inner focus-ring"
    >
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
      {row?.personId && control && row.action.type === "b3" && (
        <B3Dialog
          key={row.id}
          personId={row.personId}
          name={row.subject}
          today={today}
          control={control}
        />
      )}
      {message && <Toast key={message} message={message} onClose={closeMessage} />}
    </div>
  );
}

function Group({
  group: { label, priority, rows },
  open,
  onOpenRow,
}: {
  group: CorrectionGroup;
  open: boolean;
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
            <RowButton row={row} onOpenRow={onOpenRow} />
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
  onOpenRow,
}: {
  row: CorrectionRow;
  onOpenRow: (row: CorrectionRow, button: HTMLButtonElement) => void;
}) {
  const { action, subject } = row;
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
