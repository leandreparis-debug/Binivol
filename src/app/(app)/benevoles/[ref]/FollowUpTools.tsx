"use client";

import { useState } from "react";
import { CalendarPlus, ClipboardCheck, ShieldCheck } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { formatDate } from "@/lib/dates";
import { useFocusAfter } from "../../formations/formTools";
import { useDialogState, type DialogControl } from "./dialogControl";
import { completeFollowUpAction, planFollowUpAction, recordB3Action } from "./followUpActions";

const get = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

function Close() {
  return (
    <DialogClose asChild>
      <Button type="button" variant="ghost">
        Fermer
      </Button>
    </DialogClose>
  );
}

/** « Compléter le point »: date, short report (never shown in a list), next date. */
export function CompleteFollowUpDialog({
  followUpId,
  label,
  today,
  suggestedNext,
  short = false,
}: {
  followUpId: string;
  label: string;
  today: string;
  suggestedNext: string;
  /** On a line of « Aperçu »: a small green button, « Faire le point ». */
  short?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const { pending, feedback, errorOf, run, reset } = useFormAction<unknown>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        {short ? (
          <Button ref={trigger} size="sm">
            Faire le point
          </Button>
        ) : (
          <Button
            variant="outline"
            className="self-start"
            leftIcon={<ClipboardCheck aria-hidden="true" />}
          >
            Compléter le point
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={`Compléter : ${label}`} onCloseAutoFocus={onCloseAutoFocus}>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                completeFollowUpAction({
                  followUpId,
                  doneAt: get(f, "doneAt"),
                  summary: get(f, "summary"),
                  nextDate: get(f, "nextDate"),
                }),
              {
                onSuccess: () => {
                  markSaved();
                  setOpen(false);
                },
              },
            );
          }}
        >
          <Field
            label="Date du point"
            htmlFor={`fu-done-${followUpId}`}
            error={errorOf("doneAt")}
            required
          >
            <Input id={`fu-done-${followUpId}`} name="doneAt" type="date" defaultValue={today} />
          </Field>
          <Field
            label="Compte rendu"
            htmlFor={`fu-sum-${followUpId}`}
            hint="Court, 2 000 caractères au plus, sans donnée de santé ni de casier. Il n'apparaît dans aucune liste."
            error={errorOf("summary")}
          >
            <Textarea id={`fu-sum-${followUpId}`} name="summary" rows={5} maxLength={2000} />
          </Field>
          <Field
            label="Prochain point"
            htmlFor={`fu-next-${followUpId}`}
            hint="Par défaut, l'anniversaire de l'entrée."
            error={errorOf("nextDate")}
          >
            <Input
              id={`fu-next-${followUpId}`}
              name="nextDate"
              type="date"
              defaultValue={suggestedNext}
            />
          </Field>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <Close />
            <Button type="submit" loading={pending}>
              Enregistrer le point
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The open point of a person, `AAAA-MM-JJ`; `date` is null when none was fixed. */
export interface OpenFollowUp {
  date: string | null;
}

/** « Planifier un suivi »: a new point, or the open one moved to another day. */
export function PlanFollowUpDialog({
  personId,
  today,
  open: planned,
  control,
}: {
  personId: string;
  today: string;
  /** The point already open, null when there is none. */
  open: OpenFollowUp | null;
  control?: DialogControl;
}) {
  const [open, setOpen] = useDialogState(control);
  const { pending, feedback, errorOf, run, reset } = useFormAction<unknown>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      {!control && (
        <DialogTrigger asChild>
          <Button
            variant="outline"
            className="self-start"
            leftIcon={<CalendarPlus aria-hidden="true" />}
          >
            Planifier un suivi
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        title="Planifier un suivi"
        description={
          !planned
            ? "Un seul point est prévu à la fois."
            : planned.date
              ? `Le point prévu le ${formatDate(planned.date)} sera déplacé.`
              : "Le point sans date sera fixé à ce jour."
        }
        onCloseAutoFocus={control?.onCloseAutoFocus}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                planFollowUpAction({
                  personId,
                  date: get(f, "date"),
                  seenDate: planned?.date ?? "",
                }),
              {
                onSuccess: () => {
                  setOpen(false);
                },
              },
            );
          }}
        >
          <Field label="Date" htmlFor="plan-date" error={errorOf("date")} required>
            <Input id="plan-date" name="date" type="date" min={today} />
          </Field>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <Close />
            <Button type="submit" loading={pending}>
              Planifier
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** B3: date and outcome of the check only, never a copy of the record. */
export function B3Dialog({
  personId,
  name,
  today,
  short = false,
  control,
}: {
  personId: string;
  /** Whose B3, when the page around does not say it. */
  name?: string;
  today: string;
  /** On a line of « Aperçu »: a small green button, « Vérifier ». */
  short?: boolean;
  control?: DialogControl;
}) {
  const [open, setOpen] = useDialogState(control);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      {!control && (
        <DialogTrigger asChild>
          {short ? (
            <Button ref={trigger} size="sm" aria-label="Vérifier le B3">
              Vérifier
            </Button>
          ) : (
            <Button
              variant="outline"
              className="self-start"
              leftIcon={<ShieldCheck aria-hidden="true" />}
            >
              Enregistrer la vérification du B3
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent
        onCloseAutoFocus={control?.onCloseAutoFocus ?? onCloseAutoFocus}
        title="Vérification du B3"
        description={`${name ? `${name}. ` : ""}Binivole ne conserve jamais de copie du casier : seulement la date, l'issue et qui a vérifié. Une vérification par année civile.`}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                recordB3Action({
                  personId,
                  checkedAt: get(f, "checkedAt"),
                  status: get(f, "status"),
                }),
              {
                onSuccess: () => {
                  if (control?.onSaved) {
                    control.onSaved();
                    return;
                  }
                  markSaved();
                  setOpen(false);
                },
              },
            );
          }}
        >
          <Field label="Date de vérification" htmlFor="b3-at" error={errorOf("checkedAt")} required>
            <Input id="b3-at" name="checkedAt" type="date" defaultValue={today} />
          </Field>
          <Field label="Issue" htmlFor="b3-status" error={errorOf("status")} required>
            <Select id="b3-status" name="status" defaultValue="CLEAR">
              <option value="CLEAR">Aucune mention</option>
              <option value="FLAGGED">Mention signalée</option>
            </Select>
          </Field>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <Close />
            <Button type="submit" loading={pending}>
              Enregistrer
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
