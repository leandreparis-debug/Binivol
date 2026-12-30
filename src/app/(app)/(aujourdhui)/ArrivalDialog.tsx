"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ContactButtons } from "@/components/person/ContactButtons";
import type { FormFeedback } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { formatDayInWords } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import { addDaysIso } from "@/lib/todos";
import type { LineAction } from "@/server/today";
import type { DialogControl } from "../benevoles/[ref]/dialogControl";
import { Message, refusal, useFieldsAction, useReload } from "../formations/formTools";
import { planCandidacyReminderAction } from "./arrivalActions";

export type Arrival = Extract<LineAction, { type: "arrival" }>;

/** What was typed, held by the list: closed by mistake, it is kept. */
export interface ArrivalDraft {
  nextAction: string;
  followUpAt: string;
  /** What was saved when typing started: the server refuses if it changed since. */
  seen: Pick<Arrival, "stage" | "nextAction" | "followUpAt">;
}

const STEP_MAX = 200;
const TOO_EARLY = "Choisis une date à partir de demain.";
const GONE = "Cette personne n'est plus dans ta liste, copie ton texte avant de fermer.";

/** What is missing to reach her, in words; null when nothing is. */
function missingContact({ phone, email }: Pick<Arrival, "phone" | "email">): string | null {
  if (!phone && !email) return "Ni téléphone ni e-mail sur sa fiche.";
  if (!phone) return "Pas de téléphone sur sa fiche.";
  return email ? null : "Pas d'e-mail sur sa fiche.";
}

interface ArrivalFormProps {
  arrival: Arrival;
  /** She left the list since the dialog opened: nothing can be saved. */
  gone: boolean;
  /** Why, when it is something else than leaving the list. */
  goneText?: string | undefined;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  draft: ArrivalDraft | undefined;
  onDraft: (draft: ArrivalDraft) => void;
  /** What was saved, to say on the page: the line may be gone. */
  onSaved: (message: string) => void;
  /** What happens on the day chosen; by default, what it does in « Ma liste ». */
  hint?: string;
}

/**
 * « Appeler », « Relancer »: reach a candidate, then say what comes next and
 * when. The line leaves the list until that day.
 */
export function ArrivalDialog({
  control,
  reason,
  ...form
}: ArrivalFormProps & { control: DialogControl; reason: string }) {
  const { arrival } = form;
  const missing = missingContact(arrival);
  return (
    <Dialog open={control.open} onOpenChange={control.onOpenChange}>
      <DialogContent
        title={arrival.name}
        description={reason}
        onCloseAutoFocus={control.onCloseAutoFocus}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-start gap-1">
            <ContactButtons name={arrival.name} phone={arrival.phone} email={arrival.email} />
            {missing && <p className="text-body text-ink">{missing}</p>}
            <Link
              href={personHref(arrival.ref, "arrivee")}
              className="inline-flex min-h-11 items-center rounded-inner text-body font-semibold text-ink underline underline-offset-4 focus-ring"
            >
              Ouvrir son arrivée
            </Link>
          </div>
          <ArrivalForm {...form} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ArrivalForm({
  arrival,
  gone,
  goneText = GONE,
  today,
  draft,
  onDraft,
  onSaved,
  hint = "Elle revient dans ta liste ce jour-là.",
}: ArrivalFormProps) {
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const values: ArrivalDraft = draft ?? {
    nextAction: arrival.nextAction ?? "",
    followUpAt: addDaysIso(today, 7),
    seen: arrival,
  };
  // One object: a new one would take the focus at each render.
  const left = useMemo<FormFeedback>(() => ({ tone: "danger", text: goneText }), [goneText]);
  // While sending, the line may go away just before the answer.
  const lost = gone && !pending;
  const message = lost ? left : (feedback ?? note);
  const form = useRefusalFocus(message, !pending);
  const { reload, reloading } = useReload(() => {
    reset();
    // Kept as typed, not replaced by what is saved now.
    onDraft({ ...values, seen: arrival });
    setNote({
      tone: "ok",
      text: `La page est à jour. Prochaine étape enregistrée : ${arrival.nextAction ?? "aucune"}${arrival.nextAction?.endsWith(".") ? "" : "."} Vérifie avant d'enregistrer.`,
    });
  });
  const tomorrow = addDaysIso(today, 1);
  const wrongDay = () => {
    if (!values.followUpAt) return "Indique la date.";
    return values.followUpAt < tomorrow ? TOO_EARLY : null;
  };
  const send = async () => {
    const refused = refusal({ followUpAt: wrongDay() });
    if (refused) return refused;
    const { seen, nextAction, followUpAt } = values;
    const result = await planCandidacyReminderAction({
      candidacyId: arrival.candidacyId,
      nextAction,
      followUpAt,
      seenFollowUpAt: seen.followUpAt ?? "",
      seenNextAction: seen.nextAction,
      seenStage: seen.stage,
    });
    return !result.ok && result.error === TOO_EARLY
      ? (refusal({ followUpAt: TOO_EARLY }) ?? result)
      : result;
  };
  const save = () => {
    setNote(null);
    run(send, {
      onSuccess: () => {
        const day = new Date(`${values.followUpAt}T00:00:00.000Z`);
        const words = formatDayInWords(day, new Date(`${today}T00:00:00.000Z`), { weekday: true });
        onSaved(`Prochaine relance le ${words}, ${arrival.name}.`);
      },
    });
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
      <Field label="Prochaine étape" error={errorOf("nextAction")}>
        <Input
          maxLength={STEP_MAX}
          value={values.nextAction}
          onChange={(event) => {
            onDraft({ ...values, nextAction: event.target.value });
            corrected("nextAction");
          }}
        />
      </Field>
      <Field label="Prochaine relance" hint={hint} error={errorOf("followUpAt")} required>
        <Input
          type="date"
          min={tomorrow}
          value={values.followUpAt}
          onChange={(event) => {
            onDraft({ ...values, followUpAt: event.target.value });
            corrected("followUpAt");
          }}
        />
      </Field>
      <Message feedback={message} reload={reload} reloading={reloading} />
      <DialogBar>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={pending}
          disabled={pending || gone}
        >
          Enregistrer
        </Button>
      </DialogBar>
    </form>
  );
}
