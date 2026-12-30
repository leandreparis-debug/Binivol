"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { guarded } from "@/components/person/useFormAction";
import { EmptyState } from "@/components/ui/EmptyState";
import { Toast } from "@/components/ui/Toast";
import { listHref } from "@/lib/todayAddresses";
import { TODO_GROUP_LABELS } from "@/lib/todos";
import type { LineAction, LineGroup, TodayLine } from "@/server/today";
import type { PointDraft } from "../benevoles/suivi/PointDialog";
import { setTodoCompletedAction } from "./actions";
import type { ArrivalDraft } from "./ArrivalDialog";
import { LineDialog } from "./LineDialog";
import { TodayRow } from "./TodayRow";

const GROUPS: readonly LineGroup[] = ["overdue", "today", "week"];
/** Lines shown in a group before « Voir les autres ». */
const SHOWN = 50;

const CHANGED = "Cette ligne a changé entre-temps, elle n'est plus à faire ici.";

/** What the dialog of a line is about: another point of the same person is another thing. */
function subjectOf(action: LineAction): string {
  switch (action.type) {
    case "point":
      return action.point.id;
    case "arrival":
      return action.candidacyId;
    case "result":
      return action.recordId;
    case "pause":
      return action.person.id;
    case "gear":
      return action.personId;
    case "todo":
      return action.todoId;
    case "link":
      return action.href;
  }
}
const identityOf = (line: TodayLine) => `${line.key} ${subjectOf(line.action)}`;

const without = <T,>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

type Block = React.RefObject<HTMLElement | null>;
const rowsIn = (block: Block) => [
  ...(block.current?.querySelectorAll<HTMLElement>("[data-line-key]") ?? []),
];
/** Keys on screen, in order. */
const keysIn = (block: Block) => rowsIn(block).map((row) => row.dataset.lineKey ?? "");
const buttonOf = (block: Block, key: string) =>
  rowsIn(block)
    .find((row) => row.dataset.lineKey === key)
    ?.querySelector<HTMLElement>("[data-line-action]");
/** The line after `key` in `order` that is still there, else the one before, else the list. */
function focusAfter(block: Block, key: string, order: readonly string[]) {
  const at = order.indexOf(key);
  const near = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()];
  const next = near.map((k) => buttonOf(block, k)).find(Boolean);
  if (next) next.focus();
  else block.current?.focus({ preventScroll: true });
}

export interface TodayListProps {
  /** Everything up to Sunday, whatever the filter. */
  lines: TodayLine[];
  /** One group alone, or null. */
  view: LineGroup | null;
  /** `?tout=1`: every line of the long groups. */
  all: boolean;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  /** The account holds no function: what nobody follows still reaches it. */
  withoutFunction: boolean;
}

/**
 * The lines of « Ma liste », by group. The dialogs and the message are held
 * here, outside the lines: a line goes away once it is done. The focus then
 * goes to the next one.
 */
export function TodayList({ lines, view, all, today, withoutFunction }: TodayListProps) {
  const router = useRouter();
  const params = useSearchParams();
  const block = useRef<HTMLDivElement>(null);

  const [toast, setToast] = useState<{ id: number; message: string; undo?: () => void } | null>(
    null,
  );
  const say = (message: string, undo?: () => void) => {
    setToast((last) => ({ id: (last?.id ?? 0) + 1, message, ...(undo && { undo }) }));
  };
  const closeToast = useCallback(() => {
    setToast(null);
  }, []);

  // -------------------------------------------------------------------------
  // Focus
  // -------------------------------------------------------------------------

  /** Last line acted on, and the order it was in: its button may go away later. */
  const acted = useRef<{ key: string; order: string[] } | null>(null);
  /** A line to go to as soon as the page shows it. */
  const wanted = useRef<string | null>(null);

  useEffect(() => {
    const back = wanted.current && buttonOf(block, wanted.current);
    if (back) {
      wanted.current = null;
      acted.current = null;
      back.focus();
      return;
    }
    if (!acted.current || buttonOf(block, acted.current.key)) return;
    const { key, order } = acted.current;
    acted.current = null;
    if (document.activeElement === document.body) focusAfter(block, key, order);
  }, [lines, all]);

  // -------------------------------------------------------------------------
  // « Terminer »
  // -------------------------------------------------------------------------

  /** Being sent: read at the click, before any render. */
  const sending = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    // The page is up to date: what is still here can be done again.
    setBusy((now) =>
      now.size === 0 ? now : new Set([...now].filter((k) => sending.current.has(k))),
    );
  }, [lines]);

  const reopen = async (key: string, todoId: string) => {
    const result = await guarded(() => setTodoCompletedAction({ todoId, completed: false }));
    if (result.ok) wanted.current = key;
    say(result.ok ? "Tâche rouverte." : result.error);
    router.refresh();
  };
  const finish = async (key: string, todoId: string, button: HTMLButtonElement) => {
    if (sending.current.has(key) || busy.has(key)) return;
    sending.current.add(key);
    setBusy((now) => new Set([...now, key]));
    setErrors((now) => without(now, key));
    const order = keysIn(block);
    const result = await guarded(() => setTodoCompletedAction({ todoId, completed: true }));
    sending.current.delete(key);
    if (!result.ok) {
      setBusy((now) => new Set([...now].filter((k) => k !== key)));
      setErrors((now) => ({ ...now, [key]: result.error }));
      return;
    }
    acted.current = { key, order };
    // Not when the user has gone elsewhere meanwhile.
    if ([button, document.body].includes(document.activeElement as HTMLElement))
      focusAfter(block, key, order);
    // Finished by somebody else meanwhile: not mine to undo.
    if (result.data.already) say("Tâche déjà terminée.");
    else
      say("Tâche terminée.", () => {
        void reopen(key, todoId);
      });
    router.refresh();
  };

  // -------------------------------------------------------------------------
  // Dialogs
  // -------------------------------------------------------------------------

  const [opened, setOpened] = useState<TodayLine | null>(null);
  const [open, setOpen] = useState(false);
  /** The dialog on screen, for the answers that come late. */
  const current = useRef<string | null>(null);
  /** Saved, or gone: the focus does not go back to the button. */
  const settled = useRef(false);
  const place = useRef<{ key: string; order: string[] }>({ key: "", order: [] });
  const [points, setPoints] = useState<Record<string, PointDraft>>({});
  const [arrivals, setArrivals] = useState<Record<string, ArrivalDraft>>({});

  const identity = opened && identityOf(opened);
  const fresh = lines.find((line) => identityOf(line) === identity);
  const shown = fresh ?? opened;

  const openLine = (line: TodayLine) => {
    current.current = identityOf(line);
    settled.current = false;
    place.current = { key: line.key, order: keysIn(block) };
    setOpened(line);
    setOpen(true);
  };
  /** Ends the dialog of `id`; a late answer never closes the one opened meanwhile. */
  const settle = (id: string, key: string, message: string) => {
    say(message);
    acted.current = { key, order: place.current.order };
    if (current.current !== id) return;
    settled.current = true;
    setOpen(false);
  };

  // -------------------------------------------------------------------------

  const groups = GROUPS.map((group) => ({
    group,
    lines: lines.filter((line) => line.group === group),
  })).filter((g) => (view ? g.group === view : g.lines.length > 0));
  const calm = !view && !groups.some((g) => g.group !== "week");

  const titleHref = (line: TodayLine) => {
    if (line.action.type !== "todo") return line.href;
    const next = new URLSearchParams(params.toString());
    next.set("tache", line.action.todoId);
    return `/?${next.toString()}`;
  };

  return (
    <div
      ref={block}
      role="region"
      aria-label="À faire"
      tabIndex={-1}
      className="flex flex-col gap-8 rounded-card focus-ring"
    >
      {calm && (
        <EmptyState
          icon={<Check />}
          title="Rien ne t'attend aujourd'hui"
          {...(withoutFunction && { description: "Ce qui n'est suivi par personne arrive ici." })}
        />
      )}
      {groups.map(({ group, lines: found }) => {
        const visible = all ? found : found.slice(0, SHOWN);
        const others = found.length - visible.length;
        const firstHidden = found[SHOWN];
        return (
          <section key={group} aria-labelledby={`lines-${group}`}>
            <h2 id={`lines-${group}`} className="mb-2 text-section text-ink">
              {TODO_GROUP_LABELS[group]}
            </h2>
            {found.length === 0 ? (
              <p className="text-body text-ink">Rien ici.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border-t border-line">
                {visible.map((line) => (
                  <TodayRow
                    key={line.key}
                    line={line}
                    today={today}
                    href={titleHref(line)}
                    busy={busy.has(line.key)}
                    error={errors[line.key]}
                    onAct={(button) => {
                      if (line.action.type === "todo")
                        void finish(line.key, line.action.todoId, button);
                      else openLine(line);
                    }}
                    onReload={() => {
                      acted.current = { key: line.key, order: keysIn(block) };
                      setErrors((now) => without(now, line.key));
                      buttonOf(block, line.key)?.focus();
                      router.refresh();
                    }}
                  />
                ))}
              </ul>
            )}
            {others > 0 && (
              <Link
                href={listHref(view, { all: true })}
                scroll={false}
                onClick={() => {
                  wanted.current = firstHidden?.key ?? null;
                }}
                className="mt-2 inline-flex min-h-11 items-center rounded-inner text-body font-semibold text-ink underline underline-offset-4 focus-ring"
              >
                {others === 1 ? "Voir la dernière" : `Voir les ${String(others)} autres`}
                <span className="sr-only">, {TODO_GROUP_LABELS[group].toLowerCase()}</span>
              </Link>
            )}
          </section>
        );
      })}
      {shown && identity && (
        <LineDialog
          key={identity}
          line={shown}
          gone={!fresh}
          today={today}
          control={{
            open,
            onOpenChange: (next) => {
              if (current.current === identity) setOpen(next);
            },
            onCloseAutoFocus: (event) => {
              event.preventDefault();
              const { key, order } = place.current;
              const own = settled.current ? null : buttonOf(block, key);
              if (own) own.focus();
              else focusAfter(block, key, order);
            },
          }}
          pointDraft={points[identity]}
          onPointDraft={(draft) => {
            setPoints((now) => ({ ...now, [identity]: draft }));
          }}
          arrivalDraft={arrivals[identity]}
          onArrivalDraft={(draft) => {
            setArrivals((now) => ({ ...now, [identity]: draft }));
          }}
          onSaved={(message) => {
            setPoints((now) => without(now, identity));
            setArrivals((now) => without(now, identity));
            settle(identity, shown.key, message);
          }}
          onReloaded={() => {
            if (!fresh) settle(identity, shown.key, CHANGED);
          }}
        />
      )}
      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          {...(toast.undo && { actionLabel: "Annuler", onAction: toast.undo })}
          onClose={closeToast}
        />
      )}
    </div>
  );
}
