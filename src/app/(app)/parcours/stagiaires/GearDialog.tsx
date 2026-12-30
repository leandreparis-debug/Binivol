"use client";

import { useState } from "react";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { chosenMark } from "@/components/ui/Chosen";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import type { StepState } from "@/server/trainees";
import {
  Message,
  refusal,
  useFieldsAction,
  useFocusAfter,
  useReload,
} from "../../formations/formTools";
import { type DialogControl, useDialogState } from "../../benevoles/[ref]/dialogControl";
import { setGearAction } from "./actions";

type Step = "PLANNED" | "DONE";
const CHOICES: readonly [Step, string][] = [
  ["PLANNED", "Prévue"],
  ["DONE", "Faite"],
];

export interface GearDialogProps {
  personId: string;
  name: string;
  gear: { state: StepState; on: string | null };
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  /** The button of a row of the list: « Fixer ». */
  short?: boolean;
  /** Opened by a line of another list: no button here, the list holds the dialog. */
  control?: DialogControl;
  /** What was saved, to say on the page: the line may be gone. */
  onSaved?: (message: string) => void;
  /** The page is up to date after « Recharger »: the line may be gone. */
  onReloaded?: () => void;
}

/** « Découverte du matériel »: its day to come, the day it was done, or neither. */
export function GearDialog({ control, onSaved, ...props }: GearDialogProps) {
  const { name, gear, short = false } = props;
  const [open, setOpen] = useDialogState(control);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const label = short
    ? "Fixer"
    : { MISSING: "Fixer une date", PLANNED: "Valider", DONE: "Corriger" }[gear.state];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!control && (
        <DialogTrigger asChild>
          <Button
            ref={trigger}
            size="sm"
            variant={gear.state === "DONE" ? "ghost" : "primary"}
            aria-label={
              gear.state === "MISSING" && !short
                ? `Fixer une date pour la découverte du matériel, ${name}`
                : `${label} la découverte du matériel, ${name}`
            }
          >
            {label}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        title="Découverte du matériel"
        description={name}
        onCloseAutoFocus={control?.onCloseAutoFocus ?? onCloseAutoFocus}
      >
        <Form
          // Changed by somebody else: the window starts afresh from what is saved.
          key={`${gear.state} ${gear.on ?? ""}`}
          {...props}
          onSaved={(message) => {
            markSaved();
            onSaved?.(message);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Form({
  personId,
  name,
  gear,
  today,
  onSaved,
  onReloaded,
}: GearDialogProps & { onSaved: (message: string) => void }) {
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const form = useRefusalFocus(feedback, !pending);
  const { reload, reloading } = useReload(() => {
    reset();
    onReloaded?.();
  });
  const [step, setStep] = useState<Step>(gear.state === "MISSING" ? "PLANNED" : "DONE");
  // A day to come is proposed as today once done, a day past is no longer planned.
  const proposed = (next: Step) => {
    if (!gear.on) return next === "DONE" ? today : "";
    return next === "DONE" ? (gear.on > today ? today : gear.on) : gear.on < today ? "" : gear.on;
  };
  const [day, setDay] = useState(() => proposed(step));
  const wrong = () => {
    if (!day) return "Indique la date.";
    if (step === "DONE" && day > today) return "Cette date est dans le futur.";
    if (step === "PLANNED" && day < today) return "Choisis une date à partir d'aujourd'hui.";
    return null;
  };
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        run(
          async () =>
            refusal({ on: wrong() }) ??
            (await setGearAction({ personId, step, on: day, seen: gear })),
          {
            onSuccess: () => {
              onSaved(
                step === "DONE"
                  ? `Découverte du matériel faite, ${name}.`
                  : `Nouvelle date enregistrée pour ${name}.`,
              );
            },
          },
        );
      }}
    >
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="mb-2 text-small font-medium">Où en est-on ?</legend>
        {CHOICES.map(([value, text]) => (
          <label
            key={value}
            className={cn(
              "flex min-h-12 cursor-pointer items-center gap-3 rounded-inner px-4",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
              step === value ? [chosenMark, "bg-action"] : "bg-band hover:bg-action/45",
            )}
          >
            <input
              type="radio"
              name={`gear-${personId}`}
              className="size-5 shrink-0 accent-ink outline-none"
              checked={step === value}
              onChange={() => {
                setStep(value);
                setDay(proposed(value));
                reset();
              }}
            />
            {text}
          </label>
        ))}
      </fieldset>
      <Field
        label={step === "DONE" ? "Faite le" : "Prévue le"}
        htmlFor={`gear-day-${personId}`}
        error={errorOf("on")}
        required
      >
        <Input
          id={`gear-day-${personId}`}
          type="date"
          {...(step === "DONE" ? { max: today } : { min: today })}
          value={day}
          onChange={(event) => {
            setDay(event.target.value);
            corrected("on");
          }}
        />
      </Field>
      <Message feedback={feedback} reload={reload} reloading={reloading} />
      <DialogBar>
        {gear.state !== "MISSING" && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              run(() => setGearAction({ personId, step: "CLEARED", seen: gear }), {
                onSuccess: () => {
                  onSaved(`Date effacée pour ${name}.`);
                },
              });
            }}
          >
            Effacer la date
          </Button>
        )}
        <Button type="submit" loading={pending}>
          Enregistrer
        </Button>
      </DialogBar>
    </form>
  );
}
