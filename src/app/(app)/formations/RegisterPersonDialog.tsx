"use client";

import { useState } from "react";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { recordForPersonAction } from "./actions";
import { Message, refusal, useFocusAfter, useReload } from "./formTools";
import { DateChoice, useDateChoice, type KnownDate } from "./RegisterForm";
import { useGroupEntry, WarningsBox } from "./TrainingForms";

export interface RegisterPersonDialogProps {
  personId: string;
  name: string;
  training: { referenceId: string; code: string; label: string };
  /** Known dates to come of this training. */
  dates: KnownDate[];
}

/** « Inscrire en PSE »: one person, on a known date or another day. */
export function RegisterPersonDialog(props: RegisterPersonDialogProps) {
  const { name, training } = props;
  const [open, setOpen] = useState(false);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const title = `Inscrire en ${training.code}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={trigger} size="sm" aria-label={title}>
          Inscrire
        </Button>
      </DialogTrigger>
      <DialogContent
        title={title}
        description={`${name}. ${training.label}.`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <Form
          {...props}
          onSaved={() => {
            markSaved();
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Form({
  personId,
  training,
  dates,
  onSaved,
}: RegisterPersonDialogProps & { onSaved: () => void }) {
  const entry = useGroupEntry(recordForPersonAction);
  const form = useRefusalFocus(entry.message, !entry.pending);
  const { reload, reloading } = useReload(entry.reset);
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const date = useDateChoice(dates, () => {
    setWrong({});
    entry.reset();
  });
  const save = () => {
    if (entry.pending) return;
    const refused = refusal(date.missing);
    if (refused && !refused.ok) {
      setWrong(refused.fieldErrors ?? {});
      entry.refuse(refused.error);
      return;
    }
    setWrong({});
    entry.submit(
      {
        referenceId: training.referenceId,
        result: "REGISTERED",
        personIds: [personId],
        ...date.input,
      },
      onSaved,
    );
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <DateChoice
        id={`register-${training.referenceId}`}
        choice={date}
        errorOf={(key) => wrong[key]?.[0] ?? entry.errorOf(key)}
        otherLabel="Une autre date"
        className="grid-cols-1"
      />
      {entry.warnings && (
        <WarningsBox warnings={entry.warnings.list} pending={entry.pending} onAccept={save} />
      )}
      <Message
        feedback={entry.message?.tone === "danger" ? entry.message : null}
        reload={reload}
        reloading={reloading}
      />
      <DialogBar>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Fermer
          </Button>
        </DialogClose>
        {!entry.warnings && (
          <Button type="submit" loading={entry.pending}>
            Inscrire
          </Button>
        )}
      </DialogBar>
    </form>
  );
}
