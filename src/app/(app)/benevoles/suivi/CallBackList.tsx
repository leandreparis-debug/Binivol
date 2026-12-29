"use client";

import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { ContactButtons } from "@/components/person/ContactButtons";
import type { FormFeedback } from "@/components/person/useFormAction";
import { useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { Toast } from "@/components/ui/Toast";
import { cn } from "@/lib/cn";
import { formatDate, formatDayInWords, toDate } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import { addDaysIso, isoDay } from "@/lib/todos";
import type { CallBackPerson, CallBacks } from "@/server/services/callBacks";
import { Message, useReload } from "../../formations/formTools";
import { planFollowUpAction } from "../[ref]/followUpActions";
import { nameLinkClasses } from "./PointList";
import { PersonPageLink, useRowDialog } from "./useRowDialog";

/** People shown before « Voir tout ». */
const SHOWN = 20;

/** Why she is in the list, in words. */
function reason({ status, pauseUntil, lastMission }: CallBackPerson, today: Date): string {
  if (status === "PAUSED") {
    return pauseUntil
      ? `En pause, retour prévu le ${formatDayInWords(pauseUntil, today)}`
      : "En pause, sans date de retour";
  }
  return lastMission
    ? `Dernière mission le ${formatDayInWords(lastMission, today)}`
    : "Aucune mission depuis son arrivée";
}

function emptyText({ countingSince, startsOn }: CallBacks, today: Date): string {
  if (!countingSince || !startsOn) return "Note une première mission pour commencer.";
  return today < startsOn
    ? `Binivole compte les missions depuis le ${formatDate(countingSince)}. Les personnes à relancer apparaîtront ici à partir du ${formatDate(startsOn)}.`
    : "Personne à relancer.";
}

/** « À relancer »: people neither seen nor called for N months, with « Planifier ». */
export function CallBackList({
  today,
  canChange,
  showAll,
  allHref,
  ...callBacks
}: CallBacks & {
  today: Date;
  /** She may open the settings. */
  canChange: boolean;
  /** Everybody, not only the first ones. */
  showAll: boolean;
  /** Where « Voir tout » leads. */
  allHref: string;
}) {
  const { months, people } = callBacks;
  const titleId = useId();
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => {
    setMessage(null);
  }, []);
  // Outside the lines: a line may go away while its dialog is open.
  const { block, row, ...dialog } = useRowDialog(people);
  const shown = showAll ? people : people.slice(0, SHOWN);
  return (
    <Card ref={block} role="region" aria-labelledby={titleId} tabIndex={-1} className="focus-ring">
      <CardTitle id={titleId}>À relancer</CardTitle>
      <p className="mb-1 text-small text-ink">
        Sans mission ni point depuis {months} mois.{" "}
        {canChange && (
          <Link
            href="/admin/parametres#param-CALL_BACK_MONTHS"
            className="inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring"
          >
            Changer<span className="sr-only"> ce délai</span>
          </Link>
        )}
      </p>
      {people.length === 0 ? (
        <p className="py-2 text-body text-ink">{emptyText(callBacks, today)}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {shown.map((person) => (
            <li
              key={person.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3"
            >
              <div>
                <Link href={personHref(person.ref, "suivi")} className={nameLinkClasses}>
                  {person.name}
                </Link>
                <p className="text-small text-ink">{reason(person, today)}</p>
              </div>
              <Button
                size="sm"
                aria-haspopup="dialog"
                aria-label={`Planifier un point avec ${person.name}`}
                onClick={(event) => {
                  dialog.openRow(person, event.currentTarget);
                }}
              >
                Planifier
              </Button>
              <div className="col-span-2 empty:hidden">
                <ContactButtons name={person.name} phone={person.phone} email={person.email} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown.length < people.length && (
        <Link
          href={allHref}
          scroll={false}
          className="mt-2 inline-flex min-h-11 items-center rounded-inner text-body font-semibold text-ink underline underline-offset-4 focus-ring"
        >
          Voir tout ({people.length})
        </Link>
      )}
      {row && (
        <Dialog open={dialog.open} onOpenChange={dialog.setOpen}>
          <DialogContent
            title={row.name}
            description={reason(row, today)}
            onCloseAutoFocus={dialog.onCloseAutoFocus}
          >
            <PlanForm
              person={row}
              gone={dialog.gone}
              today={today}
              onSaved={(text) => {
                dialog.closeSaved(row.id);
                setMessage(text);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      {message && <Toast key={message} message={message} onClose={closeMessage} />}
    </Card>
  );
}

const GONE: FormFeedback = {
  tone: "danger",
  text: "Cette personne n'est plus à relancer.",
};

interface PlanProps {
  person: CallBackPerson;
  /** She left the list since the dialog opened: nothing can be saved. */
  gone: boolean;
  today: Date;
  onSaved: (message: string) => void;
}

/** « Planifier »: the date first, nothing is recorded before it is confirmed. */
function PlanForm({ person, gone, today, onSaved }: PlanProps) {
  const { pending, feedback, errorOf, run, reset } = useFormAction<unknown>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const [date, setDate] = useState(addDaysIso(isoDay(today), 7));
  // While sending, she may leave the list just before the answer.
  const lost = gone && !pending;
  const message = lost ? GONE : (feedback ?? note);
  const form = useRefusalFocus(message, !pending);
  const { reload, reloading } = useReload(() => {
    reset();
    setNote({ tone: "ok", text: "La page est à jour. Vérifie avant d'enregistrer." });
  });
  const chosen = toDate(date);
  const words = chosen && formatDayInWords(chosen, today, { weekday: true });
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || gone) return;
        setNote(null);
        run(
          () =>
            planFollowUpAction({
              personId: person.id,
              date,
              seenDate: person.openPoint ? isoDay(person.openPoint) : "",
            }),
          {
            onSuccess: () => {
              onSaved(`Point prévu ${words ?? ""} avec ${person.name}`);
            },
          },
        );
      }}
    >
      {!lost && person.openPoint && (
        <p className="text-body text-ink">
          Un point est déjà prévu le {formatDayInWords(person.openPoint, today)}. Il prendra cette
          date.
        </p>
      )}
      <Field
        label="Date du point"
        hint={words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : undefined}
        error={errorOf("date")}
        required
      >
        <Input
          type="date"
          min={isoDay(today)}
          value={date}
          onChange={(event) => {
            setDate(event.target.value);
          }}
        />
      </Field>
      <Message feedback={message} reload={reload} reloading={reloading} />
      {lost && <PersonPageLink personRef={person.ref} />}
      <DialogBar>
        <Button type="submit" size="lg" className="w-full" loading={pending} disabled={gone}>
          Planifier le point
        </Button>
      </DialogBar>
    </form>
  );
}
