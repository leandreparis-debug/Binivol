"use client";

import { useState } from "react";
import { XCircle } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { MISSION_REASON_MAX } from "@/lib/missions";
import { cancelMissionAction } from "../actions";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";

/** Cancels a mission, with a reason. It cannot be undone, and the list is kept. */
export function CancelMission({ missionId }: { missionId: string }) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  const formRef = useRefusalFocus(feedback, !pending);
  const error = errorOf("reason");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" leftIcon={<XCircle className="size-5" aria-hidden="true" />}>
          Annuler la mission
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Annuler la mission"
        description="Les présences ne compteront plus. Tu ne pourras pas revenir en arrière."
      >
        <form
          ref={formRef}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = new FormData(event.currentTarget).get("reason");
            run(() => cancelMissionAction({ missionId, reason }), {
              onSuccess: () => {
                setOpen(false);
              },
            });
          }}
        >
          <Field
            label="Motif"
            hint="Ne mets pas de nom de personne ici."
            required
            {...(error && { error })}
          >
            <Textarea name="reason" rows={3} maxLength={MISSION_REASON_MAX} />
          </Field>
          {!error && <FormMessage feedback={feedback} />}
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Fermer</Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              Annuler la mission
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
