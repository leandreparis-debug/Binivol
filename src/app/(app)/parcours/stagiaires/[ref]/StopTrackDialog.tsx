"use client";

import { useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { stopTrackAction } from "../actions";

/** « Ne vise pas le PSE »: ends the track, after saying what stays. The page then leads to her own. */
export function StopTrackDialog({
  personId,
  name,
  registeredOn,
  wish,
}: {
  personId: string;
  name: string;
  /** Day of her registration for the PSE, in words. */
  registeredOn: string | null;
  /** She asked for the PSE. */
  wish: boolean;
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
        <Button variant="ghost">Ne vise pas le PSE</Button>
      </DialogTrigger>
      <DialogContent
        title="Ne vise pas le PSE ?"
        description={`${name} quitte la liste des stagiaires. Ses formations et son journal restent.`}
      >
        <div className="flex flex-col gap-4">
          {registeredOn && <p>{`Son inscription au PSE du ${registeredOn} reste.`}</p>}
          {wish && <p>Sa demande de PSE reste.</p>}
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Fermer</Button>
            </DialogClose>
            <Button
              loading={pending}
              onClick={() => {
                run(() => stopTrackAction({ personId }), {
                  onSuccess: () => {
                    setOpen(false);
                  },
                });
              }}
            >
              Arrêter le parcours
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
