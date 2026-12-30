"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import type { FormFeedback } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { chosenMark } from "@/components/ui/Chosen";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, fieldErrorClasses, Input } from "@/components/ui/Field";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { TRAINING_RESULT_LABELS } from "@/lib/labels";
import type { ActionResult } from "@/server/actions/defineAction";
import { type DialogControl, useDialogState } from "../benevoles/[ref]/dialogControl";
import { moveRegistrationAction, validateTrainingAction } from "./actions";
import { isRecent } from "./dateText";
import { Message, refusal, useFieldsAction, useFocusAfter, useReload } from "./formTools";
import { useBoard } from "./RegisterBoard";

type Outcome = "PASSED" | "FAILED" | "ABSENT" | "MOVE";
const OUTCOMES: readonly [Outcome, string][] = [
  ["PASSED", TRAINING_RESULT_LABELS.PASSED],
  ["FAILED", TRAINING_RESULT_LABELS.FAILED],
  ["ABSENT", TRAINING_RESULT_LABELS.ABSENT],
  ["MOVE", "Changer la date"],
];

/** Refusals of the server about the date typed: shown under its field. */
const ABOUT_THE_DATE =
  /^(Indique la date|La date (d'obtention|de la formation) |Cette personne est déjà inscrite)/;

export interface ValidateTrainingProps {
  recordId: string;
  code: string;
  name: string;
  /** First day of the date, or the day of the line, `AAAA-MM-JJ`; null when the line has none. */
  start: string | null;
  /** Last day of the training: the one proposed as its obtention date. */
  day: string | null;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  /** The server says that a failure or an absence puts the person in « À inscrire ». */
  comesBack: boolean;
  /** Opened by a line of another list: no button here, the list holds the dialog. */
  control?: DialogControl;
  /** What was saved, to say on the page: the line may be gone. By default, the board around says it. */
  onSaved?: (message: string) => void;
  /** The page is up to date after « Recharger »: the line may be gone. */
  onReloaded?: () => void;
}

/** « Valider »: the result of one planned training, or its new date. */
export function ValidateTraining({ control, onSaved, ...props }: ValidateTrainingProps) {
  const [open, setOpen] = useDialogState(control);
  const board = useBoard();
  const { code, name, day } = props;
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!control && (
        <DialogTrigger asChild>
          <Button
            ref={trigger}
            size="sm"
            aria-label={`Valider ${code}, ${name}`}
            leftIcon={<Check className="size-4" aria-hidden="true" />}
          >
            Valider
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        title="Valider la formation"
        description={`${code}, ${name}. ${day ? `Prévue le ${formatDate(day)}.` : "Date inconnue."}`}
        onCloseAutoFocus={control?.onCloseAutoFocus ?? onCloseAutoFocus}
      >
        <ValidateForm
          {...props}
          onSaved={(message) => {
            markSaved();
            (onSaved ?? board.announce)(message);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ValidateForm({
  recordId,
  name,
  start,
  day,
  today,
  comesBack,
  onSaved,
  onReloaded,
}: ValidateTrainingProps & { onSaved: (message: string) => void }) {
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = feedback ?? note;
  const form = useRefusalFocus(message, !pending);
  // Nothing chosen in advance: a result is never saved by a hasty click.
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // What the user saw when choosing: the server refuses if the line moved since.
  const [seenDate, setSeenDate] = useState(start);
  const proposed = day && day > today ? today : (day ?? "");
  /** Null: the day proposed. */
  const [typed, setTyped] = useState<string | null>(null);
  const obtained = typed ?? proposed;
  const [trainingDay, setTrainingDay] = useState("");
  const [newDay, setNewDay] = useState("");
  const { reload, reloading } = useReload(() => {
    reset();
    setSeenDate(start);
    setNote({ tone: "ok", text: "La page est à jour. Vérifie avant d'enregistrer." });
    onReloaded?.();
  });
  const notYet = start !== null && start > today;
  const missed = outcome === "FAILED" || outcome === "ABSENT";
  const field =
    outcome === "PASSED"
      ? { label: "Date d'obtention", value: obtained, set: setTyped, max: today }
      : outcome === "MOVE"
        ? { label: "Nouvelle date", value: newDay, set: setNewDay }
        : missed && !day
          ? { label: "Date de la formation", value: trainingDay, set: setTrainingDay, max: today }
          : null;

  const dateError = () => {
    if (!field) return null;
    const names = { PASSED: "la date d'obtention", MOVE: "la nouvelle date" };
    const what =
      outcome === "PASSED" || outcome === "MOVE" ? names[outcome] : "la date de la formation";
    if (!field.value) return `Indique ${what}.`;
    return field.max && field.value > field.max
      ? `L${what.slice(1)} ne peut pas être dans le futur.`
      : null;
  };
  const send = async (): Promise<ActionResult<null>> => {
    const refused = refusal({
      outcome: outcome && !(missed && notYet) ? null : "Choisis un résultat.",
      date: dateError(),
    });
    if (refused || !outcome) return refused ?? { ok: false, error: "Choisis un résultat." };
    const result =
      outcome === "MOVE"
        ? await moveRegistrationAction({ id: recordId, day: newDay, seenDate })
        : await validateTrainingAction({
            id: recordId,
            outcome,
            // The line keeps the date it has.
            ...(field && { date: field.value }),
            seenDate,
          });
    if (result.ok || !field) return result;
    const wrong =
      result.fieldErrors?.date?.[0] ??
      result.fieldErrors?.day?.[0] ??
      (ABOUT_THE_DATE.test(result.error) ? result.error : null);
    return refusal({ date: wrong }) ?? result;
  };
  const wrongOutcome = errorOf("outcome");
  const wrongDate = errorOf("date");
  const old =
    trainingDay !== "" &&
    !isRecent(new Date(`${trainingDay}T00:00:00.000Z`), new Date(`${today}T00:00:00.000Z`));

  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        setNote(null);
        const what = outcome === "MOVE" ? "Nouvelle date enregistrée" : "Résultat enregistré";
        run(send, {
          onSuccess: () => {
            onSaved(`${what} pour ${name}.`);
          },
        });
      }}
    >
      {day && day > today && (
        <p className="rounded-inner bg-warn-soft px-3 py-2 text-small font-semibold text-ink">
          {notYet
            ? "Cette formation n'a pas encore eu lieu. Si le jour est faux, choisis « Changer la date »."
            : "Cette date n'est pas encore passée."}
        </p>
      )}
      <fieldset
        className="flex min-w-0 flex-col gap-2"
        aria-describedby={wrongOutcome ? `vt-${recordId}-error` : undefined}
      >
        <legend className="mb-2 text-small font-medium text-ink">Résultat</legend>
        {OUTCOMES.map(([value, label]) => (
          <label
            key={value}
            className={cn(
              "flex min-h-12 cursor-pointer items-center gap-3 rounded-inner px-4 text-body text-ink",
              "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
              outcome === value ? [chosenMark, "bg-action"] : "bg-band hover:bg-action/45",
            )}
          >
            <input
              type="radio"
              className="size-5 shrink-0 accent-ink outline-none"
              name={`vt-${recordId}`}
              value={value}
              checked={outcome === value}
              disabled={notYet && (value === "FAILED" || value === "ABSENT")}
              data-wrong={wrongOutcome && value === "PASSED" ? true : undefined}
              onChange={() => {
                setOutcome(value);
                setNote(null);
                // The message was about the previous choice.
                reset();
              }}
            />
            {label}
          </label>
        ))}
        {wrongOutcome && (
          <p id={`vt-${recordId}-error`} role="alert" className={fieldErrorClasses}>
            {wrongOutcome}
          </p>
        )}
      </fieldset>
      {field && (
        <Field key={outcome} label={field.label} {...(wrongDate && { error: wrongDate })} required>
          <Input
            type="date"
            max={field.max}
            value={field.value}
            onChange={(e) => {
              field.set(e.target.value);
              corrected("date");
            }}
          />
        </Field>
      )}
      {missed && (
        <p className="text-small text-ink">
          {!comesBack
            ? "La personne ne revient pas dans À inscrire."
            : old
              ? "Cette date a 12 mois ou plus. La personne revient dans À inscrire seulement si elle a une demande ou une formation expirée."
              : "La personne revient dans À inscrire."}
        </p>
      )}
      <Message feedback={message} reload={reload} reloading={reloading} />
      <DialogBar>
        <DialogClose asChild>
          <Button variant="ghost">Fermer</Button>
        </DialogClose>
        <Button type="submit" loading={pending}>
          Enregistrer
        </Button>
      </DialogBar>
    </form>
  );
}
