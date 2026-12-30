"use client";

import { useState } from "react";
import { ContactButtons } from "@/components/person/ContactButtons";
import type { FormFeedback } from "@/components/person/useFormAction";
import { useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { formatDayInWords } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { addDaysIso, isoDay } from "@/lib/todos";
import { addMonthsUtc } from "@/server/reference";
import { Message, useReload } from "../../formations/formTools";
import { completeFollowUpAction, planFollowUpAction } from "../[ref]/followUpActions";
import type { PointRow } from "./PointList";
import { PersonPageLink } from "./useRowDialog";

const REPORT_MAX = 2000;
const NEXT = [
  { months: 3, label: "Dans 3 mois", kind: "OTHER" },
  { months: 6, label: "Dans 6 mois", kind: "OTHER" },
  { months: 12, label: "Dans un an", kind: "ANNUAL" },
] as const;

const GONE: FormFeedback = {
  tone: "danger",
  text: "Ce point n'est plus dans la liste, copie ton texte avant de fermer.",
};

/** What was typed, held by the list: closed by mistake, it is kept. */
export interface PointDraft {
  report: string;
  /** Day of the point when typing started: the server refuses if it changed since. */
  seenDate: string;
}

interface PointFormProps {
  point: PointRow;
  /** The point left the list since the dialog opened: nothing can be saved. */
  gone: boolean;
  today: Date;
  draft: PointDraft | undefined;
  onDraft: (draft: PointDraft) => void;
  /** What was recorded, to say on the page: the line may be gone. */
  onSaved: (message: string) => void;
}

/** « Faire »: reach the person, write what was said, choose the next point, or postpone. */
export function PointDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  ...form
}: PointFormProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { point, today } = form;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={point.name}
        description={`${FOLLOW_UP_KIND_LABELS[point.kind]}, prévu le ${formatDayInWords(point.scheduledAt, today)}`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex flex-col gap-4">
          <ContactButtons name={point.name} phone={point.phone} email={point.email} />
          <PointForm {...form} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PointForm({ point, gone, today, draft, onDraft, onSaved }: PointFormProps) {
  const { pending, feedback, errorOf, run, reset } = useFormAction<unknown>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const { otherOpenAt: other, scheduledAt } = point;
  const { report, seenDate } = draft ?? { report: "", seenDate: isoDay(scheduledAt) };
  const [asked, setAsked] = useState<"save" | "postpone">("save");
  const [months, setMonths] = useState<(typeof NEXT)[number]["months"]>(12);
  // While sending, the line may go away just before the answer.
  const lost = gone && !pending;
  const message = lost ? GONE : (feedback ?? note);
  const form = useRefusalFocus(message, !pending);
  const { reload, reloading } = useReload(() => {
    reset();
    // The text stays, for the point as it is now.
    if (draft) onDraft({ report, seenDate: isoDay(scheduledAt) });
    setNote({ tone: "ok", text: "La page est à jour. Vérifie avant d'enregistrer." });
  });

  const words = (day: Date) => formatDayInWords(day, today, { weekday: true });
  const nextDay = addMonthsUtc(today, months);
  const inAWeek = new Date(`${addDaysIso(isoDay(today), 7)}T00:00:00.000Z`);
  // The server moves the earliest open point, and « Reporter » never brings one forward.
  const canPostpone = !gone && (!other || scheduledAt <= other) && scheduledAt < inAWeek;

  const save = () => {
    setAsked("save");
    setNote(null);
    run(
      () =>
        completeFollowUpAction({
          followUpId: point.id,
          doneAt: isoDay(today),
          summary: report,
          // With another point open, the server plans none.
          ...(other
            ? { nextDate: other > today ? isoDay(other) : "", nextKind: undefined }
            : { nextDate: isoDay(nextDay), nextKind: NEXT.find((n) => n.months === months)?.kind }),
          seenDate,
        }),
      {
        onSuccess: () => {
          onSaved(`Point fait avec ${point.name}`);
        },
      },
    );
  };
  const postpone = () => {
    setAsked("postpone");
    setNote(null);
    run(
      () =>
        planFollowUpAction({
          personId: point.personId,
          date: isoDay(inAWeek),
          seenDate,
        }),
      {
        onSuccess: () => {
          onSaved(`Point reporté au ${words(inAWeek)}`);
        },
      },
    );
  };

  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && !gone) save();
      }}
    >
      <Field
        label="Ce qui s'est dit"
        hint="Court, 2 000 caractères au plus, sans donnée de santé ni de casier. Il n'apparaît dans aucune liste."
        error={errorOf("summary")}
      >
        <Textarea
          rows={4}
          maxLength={REPORT_MAX}
          value={report}
          onChange={(event) => {
            onDraft({ report: event.target.value, seenDate });
          }}
        />
      </Field>
      {lost ? null : other ? (
        <p className="text-body text-ink">Un autre point est déjà prévu le {words(other)}.</p>
      ) : (
        <div role="group" aria-label="Prochain point">
          <p aria-hidden="true" className="mb-2 text-small font-medium text-ink">
            Prochain point
          </p>
          <div className="flex flex-wrap gap-2">
            {NEXT.map((next) => (
              <button
                key={next.months}
                type="button"
                aria-pressed={next.months === months}
                className={cn(filterClasses(next.months === months), "max-sm:px-3")}
                onClick={() => {
                  setMonths(next.months);
                }}
              >
                <SteadyLabel>{next.label}</SteadyLabel>
              </button>
            ))}
          </div>
          <p aria-live="polite" className="mt-2 text-small text-ink">
            Prochain point le {words(nextDay)}.
          </p>
        </div>
      )}
      <Message feedback={message} reload={reload} reloading={reloading} />
      {lost && <PersonPageLink personRef={point.ref} />}
      <DialogBar>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={pending && asked === "save"}
          disabled={pending || gone}
        >
          Enregistrer le point
        </Button>
        {canPostpone && (
          <Button
            size="lg"
            variant="soft"
            className="w-full"
            loading={pending && asked === "postpone"}
            disabled={pending}
            onClick={postpone}
          >
            Reporter d&apos;une semaine
          </Button>
        )}
      </DialogBar>
    </form>
  );
}
