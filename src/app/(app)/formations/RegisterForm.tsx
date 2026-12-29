"use client";

import Link from "next/link";
import { useState } from "react";
import { UserMinus } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, fieldErrorClasses, Input, Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import type { NeedGroup } from "@/server/services/trainingNeeds";
import type { NeedReason } from "@/server/trainingNeeds";
import { removeWishAction } from "./actions";
import {
  aboveBar,
  guarded,
  ignoreEnter,
  peopleError,
  peopleText,
  refusal,
  StickyBar,
  useMessageFocus,
} from "./formTools";
import { useGroupEntry, WarningsBox } from "./TrainingForms";

/** A date to come of this training; no `sessionId` for one known from its lines only. */
export interface KnownDate {
  sessionId: string | null;
  /** `AAAA-MM-JJ`. */
  day: string;
  label: string;
}

/** Why somebody is in « À inscrire », in plain words. */
export function needReasonText(reason: NeedReason): string {
  if (reason.kind === "NO_DATE") return "Inscription sans date";
  if (reason.at === null && reason.kind === "FAILED") return "Pas obtenue, date inconnue";
  if (reason.at === null && reason.kind === "ABSENT") return "Absence, date inconnue";
  const day = formatDate(reason.at);
  switch (reason.kind) {
    case "WISH": {
      const priority = reason.priority > 0 ? `, priorité ${String(reason.priority)}` : "";
      const comment = reason.comment ? ` : ${reason.comment}` : "";
      return `Demande du ${day}${priority}${comment}`;
    }
    case "FAILED":
      return `Pas obtenue le ${day}`;
    case "ABSENT":
      return `Absence le ${day}`;
    case "DATE_CANCELLED":
      return `Date du ${day} annulée`;
    case "EXPIRED":
      return `Expirée depuis le ${day}`;
    case "EXPIRING":
      return `Expire le ${day}`;
  }
}

/** « Retirer la demande » (entered by mistake), with what stays once it is gone. */
function RemoveWishDialog({
  wishId,
  name,
  code,
  others,
}: {
  wishId: string;
  name: string;
  code: string;
  others: NeedReason[];
}) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, run, reset } = useFormAction<null>();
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
        title="Retirer la demande"
        description={`La demande de ${name} pour ${code} est retirée.`}
      >
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink">
            {others.length > 0
              ? `${name} reste dans À inscrire : ${others.map(needReasonText).join(", ")}.`
              : `${name} ne sera plus dans À inscrire pour cette formation.`}
          </p>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button
              loading={pending}
              onClick={() => {
                run(() => guarded(() => removeWishAction({ id: wishId })), {
                  onSuccess: () => {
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
const keyOf = (date: KnownDate) => date.sessionId ?? date.day;

/** Who waits for one training: tick the people, pick a date, register them. */
export function RegisterForm({ group, dates }: { group: NeedGroup; dates: KnownDate[] }) {
  const entry = useGroupEntry(undefined, (n) => `${peopleText(n)} inscrite${n > 1 ? "s" : ""}.`);
  const form = useMessageFocus(entry.message, !entry.pending);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [choice, setChoice] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const id = `reg-${group.referenceId}`;
  // The first date to come unless another one is picked.
  const known = choice === OTHER ? undefined : (dates.find((d) => keyOf(d) === choice) ?? dates[0]);
  // Somebody who left the list since is not sent.
  const personIds = group.people.map((p) => p.personId).filter((p) => ticked.has(p));
  const errorOf = (key: string) => wrong[key]?.[0] ?? entry.errorOf(key);

  const change = () => {
    setWrong({});
    entry.reset();
  };
  const save = () => {
    if (entry.pending) return;
    const refused = refusal({
      personIds: peopleError(personIds.length),
      date: !known && !day ? "Choisis le jour." : null,
    });
    if (refused && !refused.ok) {
      setWrong(refused.fieldErrors ?? {});
      entry.refuse(refused.error);
      return;
    }
    setWrong({});
    entry.submit(
      {
        referenceId: group.referenceId,
        result: "REGISTERED",
        personIds,
        sessionId: known?.sessionId ?? null,
        // A known session gives its own day.
        date: known ? (known.sessionId ? "" : known.day) : day,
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
      className={cn("flex flex-col gap-4", aboveBar)}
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
                <ul id={why} className="flex flex-col pl-11 text-small break-words text-ink-2">
                  {person.reasons.map((reason) => (
                    <li key={reason.kind}>{needReasonText(reason)}</li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2 max-sm:pl-9">
                <Link
                  href={`/benevoles/${person.ref}?onglet=formations`}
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
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date" htmlFor={`${id}-date`}>
          <Select
            id={`${id}-date`}
            value={known ? keyOf(known) : OTHER}
            onChange={(e) => {
              setChoice(e.target.value);
              change();
            }}
          >
            {dates.map((d) => (
              <option key={keyOf(d)} value={keyOf(d)}>
                {d.label}
              </option>
            ))}
            <option value={OTHER}>Autre date</option>
          </Select>
        </Field>
        {!known && (
          <Field label="Jour" htmlFor={`${id}-day`} error={errorOf("date")} required>
            <Input
              id={`${id}-day`}
              type="date"
              value={day}
              onKeyDown={ignoreEnter}
              onChange={(e) => {
                setDay(e.target.value);
                change();
              }}
            />
          </Field>
        )}
      </div>
      <StickyBar floating={personIds.length > 0 && !entry.warnings}>
        {entry.warnings && (
          <WarningsBox warnings={entry.warnings.list} pending={entry.pending} onAccept={save} />
        )}
        <div data-message="">
          <FormMessage feedback={entry.message} />
        </div>
        {!entry.warnings && (
          <Button className="w-full" loading={entry.pending} onClick={save}>
            {personIds.length === 0 ? "Inscrire" : `Inscrire ${peopleText(personIds.length)}`}
          </Button>
        )}
      </StickyBar>
    </form>
  );
}
