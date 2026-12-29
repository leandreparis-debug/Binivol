"use client";

import Link from "next/link";
import { createContext, useContext, useRef, useState } from "react";
import { UserMinus } from "lucide-react";
import { useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, fieldErrorClasses, Input, Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import type { NeedGroup } from "@/server/services/trainingNeeds";
import type { NeedReason } from "@/server/trainingNeeds";
import { personHref } from "@/lib/personTabs";
import { removeWishAction } from "./actions";
import { needReasonText, pseMissingText } from "./dateText";
import { ignoreEnter, Message, peopleError, peopleText, refusal, useReload } from "./formTools";
import { useGroupEntry, WarningsBox } from "./TrainingForms";

/** A date to come of this training; no `sessionId` for one known from its lines only. */
export interface KnownDate {
  sessionId: string | null;
  /** `AAAA-MM-JJ`. */
  day: string;
  label: string;
  /** A course already started: never chosen unless picked. */
  started: boolean;
}

interface Board {
  /** Says what was done, at page level: the card used may be gone by then. */
  announce: (text: string) => void;
  /** Takes the focus back to that message. */
  focus: () => void;
}

const BoardContext = createContext<Board>({ announce: () => undefined, focus: () => undefined });

/** To say something at page level, inside a `RegisterBoard`. */
export const useBoard = () => useContext(BoardContext);

/** Around the cards of « À inscrire »: the confirmation stays when a card leaves. */
export function RegisterBoard({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  const [board] = useState<Board>(() => ({
    announce: setMessage,
    focus: () => status.current?.focus(),
  }));
  return (
    <BoardContext value={board}>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={
          message ? "rounded-inner bg-band px-4 py-3 text-body text-ink focus-ring" : "sr-only"
        }
      >
        {message}
      </p>
      {children}
    </BoardContext>
  );
}

/**
 * « Retirer la demande » (entered by mistake), with what stays once it is gone.
 * Inside a `RegisterBoard`. `held`: she has the training already (person page).
 */
export function RemoveWishDialog({
  wishId,
  name,
  code,
  others = [],
  held = false,
}: {
  wishId: string;
  name: string;
  code: string;
  others?: NeedReason[];
  held?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const removed = useRef(false);
  const board = useContext(BoardContext);
  const { pending, feedback, run, reset } = useFormAction<null>();
  const { reload, reloading } = useReload(() => {
    removed.current = false;
    reset();
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Retirer la demande de ${name}`}
          leftIcon={<UserMinus className="size-4" aria-hidden="true" />}
        >
          Retirer la demande
        </Button>
      </DialogTrigger>
      <DialogContent
        // The button that opened the dialog leaves with the request.
        onCloseAutoFocus={(event) => {
          if (!removed.current) return;
          event.preventDefault();
          board.focus();
        }}
        title="Retirer la demande"
        description={`${code}, ${name}.`}
      >
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink">
            {held && `${name} a déjà cette formation.`}
            {!held &&
              (others.length > 0
                ? `${name} reste dans À inscrire : ${others.map(needReasonText).join(", ")}.`
                : `${name} ne sera plus dans À inscrire pour cette formation.`)}
          </p>
          <Message
            feedback={feedback}
            reload={() => {
              // Her line may leave with the reload, and this dialog with it.
              removed.current = true;
              board.announce("La liste est à jour.");
              reload();
            }}
            reloading={reloading}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button
              loading={pending}
              onClick={() => {
                run(() => removeWishAction({ id: wishId }), {
                  onSuccess: () => {
                    removed.current = true;
                    board.announce(`La demande de ${name} pour ${code} est retirée.`);
                    setOpen(false);
                  },
                });
              }}
            >
              Retirer la demande
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const OTHER = "other";

/** The date picked. No session id when it had none yet. */
type Choice = { day: string; sessionId: string | null } | typeof OTHER | null;

const pick = (date: KnownDate): Choice => ({ day: date.day, sessionId: date.sessionId });
const valueOf = (date: KnownDate) => `${date.day}|${date.sessionId ?? ""}`;

/**
 * The date picked among those offered now. It is found again once its session
 * is created, and never replaced by another one.
 */
function resolve(dates: KnownDate[], choice: Choice): KnownDate | undefined {
  if (choice === OTHER || choice === null) return undefined;
  const sameDay = dates.filter((d) => d.day === choice.day);
  return (
    sameDay.find((d) => d.sessionId === choice.sessionId) ??
    (choice.sessionId === null && sameDay.length === 1 ? sameDay[0] : undefined)
  );
}

function firstChoice(dates: KnownDate[]): Choice {
  if (dates.length === 0) return OTHER;
  const next = dates.find((d) => !d.started);
  return next ? pick(next) : null;
}

/**
 * The choice of a date to register somebody: one of the known ones, or another
 * day. `onChange` runs at each change, to take the old messages away.
 */
export function useDateChoice(dates: KnownDate[], onChange: () => void) {
  // Fixed once: a date added or started later does not move it.
  const [choice, setChoice] = useState<Choice>(() => firstChoice(dates));
  const [day, setDay] = useState("");
  const known = resolve(dates, choice);
  return {
    dates,
    day,
    known,
    other: choice === OTHER,
    /** The date picked is no longer proposed. */
    gone:
      choice !== OTHER && choice !== null && !known
        ? `La date du ${formatDate(choice.day)} n'est plus proposée. Choisis une autre date.`
        : undefined,
    chosenDay: choice === OTHER ? day : known?.day,
    /** What is missing before sending. */
    missing: {
      choice: choice !== OTHER && !known ? "Choisis une date." : null,
      date: choice === OTHER && !day ? "Choisis le jour." : null,
    },
    /** For the actions that register: a known session gives its own day. */
    input: {
      sessionId: known?.sessionId ?? null,
      seenDate: known?.sessionId ? known.day : null,
      date: known ? (known.sessionId ? "" : known.day) : day,
    },
    pickValue: (value: string) => {
      const next = dates.find((d) => valueOf(d) === value);
      setChoice(next ? pick(next) : OTHER);
      onChange();
    },
    pickDay: (value: string) => {
      setDay(value);
      onChange();
    },
  };
}

/** The fields of `useDateChoice`: the known dates, then the day of another one. */
export function DateChoice({
  id,
  choice,
  errorOf,
  otherLabel = "Autre date",
  className = "sm:grid-cols-2",
}: {
  id: string;
  choice: ReturnType<typeof useDateChoice>;
  errorOf: (key: "choice" | "date") => string | undefined;
  otherLabel?: string;
  className?: string;
}) {
  const { dates, known, other, gone, day, pickValue, pickDay } = choice;
  return (
    <div className={cn("grid gap-3", className)}>
      <Field label="Date" htmlFor={`${id}-date`} error={errorOf("choice") ?? gone}>
        <Select
          id={`${id}-date`}
          value={other ? OTHER : known ? valueOf(known) : ""}
          onChange={(e) => {
            pickValue(e.target.value);
          }}
        >
          {!other && !known && (
            <option value="" disabled>
              Choisis une date
            </option>
          )}
          {dates.map((d) => (
            <option key={valueOf(d)} value={valueOf(d)}>
              {d.label}
            </option>
          ))}
          <option value={OTHER}>{otherLabel}</option>
        </Select>
      </Field>
      {other && (
        <Field label="Jour" htmlFor={`${id}-day`} error={errorOf("date")} required>
          <Input
            id={`${id}-day`}
            type="date"
            value={day}
            onKeyDown={ignoreEnter}
            onChange={(e) => {
              pickDay(e.target.value);
            }}
          />
        </Field>
      )}
    </div>
  );
}

/** Who waits for one training: tick the people, pick a date, register them. */
export function RegisterForm({ group, dates }: { group: NeedGroup; dates: KnownDate[] }) {
  const board = useContext(BoardContext);
  // Announced here, in the same pass as the save: the card may leave right after.
  const entry = useGroupEntry(undefined, (n) => {
    const text = `${peopleText(n)} inscrite${n > 1 ? "s" : ""}${onDay}.`;
    board.announce(text);
    board.focus();
    return text;
  });
  const form = useRefusalFocus(entry.message, !entry.pending);
  const { reload, reloading } = useReload(() => {
    entry.reset();
    board.announce("La liste est à jour.");
  });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const id = `reg-${group.referenceId}`;
  const change = () => {
    board.announce("");
    setWrong({});
    entry.reset();
  };
  const date = useDateChoice(dates, change);
  const onDay = date.chosenDay ? ` le ${formatDate(date.chosenDay)}` : "";
  // Not ready for the PSE: listed, without a box.
  const free = group.people.filter((p) => !p.blocked);
  // Somebody who left the list since is not sent.
  const personIds = free.map((p) => p.personId).filter((p) => ticked.has(p));
  const errorOf = (key: string) => wrong[key]?.[0] ?? entry.errorOf(key);

  const save = () => {
    if (entry.pending) return;
    const refused = refusal({
      personIds: peopleError(personIds.length),
      ...date.missing,
    });
    if (refused && !refused.ok) {
      setWrong(refused.fieldErrors ?? {});
      entry.refuse(refused.error);
      return;
    }
    change();
    entry.submit(
      {
        referenceId: group.referenceId,
        result: "REGISTERED",
        personIds,
        ...date.input,
      },
      () => {
        setTicked(new Set());
      },
    );
  };

  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveStickyBar(true))}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <ul className="flex flex-col divide-y divide-line">
        {group.people.map((person) => {
          const why = `${id}-${person.personId}`;
          return (
            <li
              key={person.personId}
              className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3"
            >
              <div className="flex min-w-0 flex-col">
                {person.blocked ? (
                  <p className="flex min-h-11 items-center pl-11 text-body text-ink">
                    {person.name}
                  </p>
                ) : (
                  <Checkbox
                    label={person.name}
                    aria-describedby={why}
                    data-wrong={errorOf("personIds") ? true : undefined}
                    onKeyDown={ignoreEnter}
                    checked={ticked.has(person.personId)}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(person.personId);
                      else next.delete(person.personId);
                      setTicked(next);
                      change();
                    }}
                  />
                )}
                <ul id={why} className="flex flex-col pl-11 text-small break-words text-ink-2">
                  {person.reasons.map((reason) => (
                    <li key={reason.kind}>{needReasonText(reason)}</li>
                  ))}
                  {person.blocked && <li className="text-ink">{pseMissingText(person.blocked)}</li>}
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2 max-sm:pl-9">
                <Link
                  href={personHref(person.ref, "formations")}
                  aria-label={`Voir la fiche de ${person.name}`}
                  className="inline-flex min-h-11 items-center rounded-control px-2 text-small text-ink underline underline-offset-4 focus-ring"
                >
                  Voir la fiche
                </Link>
                {person.wishId && (
                  <RemoveWishDialog
                    wishId={person.wishId}
                    name={person.name}
                    code={group.code}
                    others={person.reasons.filter((r) => r.kind !== "WISH")}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {errorOf("personIds") && (
        <p role="alert" className={fieldErrorClasses}>
          {errorOf("personIds")}
        </p>
      )}
      {free.length > 0 && (
        <>
          <DateChoice id={id} choice={date} errorOf={errorOf} />
          <StickyBar floating={personIds.length > 0 && !entry.warnings}>
            {entry.warnings && (
              <WarningsBox warnings={entry.warnings.list} pending={entry.pending} onAccept={save} />
            )}
            {/* A success is said at page level. */}
            <Message
              feedback={entry.message?.tone === "danger" ? entry.message : null}
              reload={reload}
              reloading={reloading}
            />
            {!entry.warnings && (
              <Button className="w-full" loading={entry.pending} onClick={save}>
                {personIds.length === 0
                  ? "Inscrire"
                  : `Inscrire ${peopleText(personIds.length)}${onDay}`}
              </Button>
            )}
          </StickyBar>
        </>
      )}
    </form>
  );
}
