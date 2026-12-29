"use client";

import { useRouter } from "next/navigation";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/Dialog";
import { startTrackAction } from "../../parcours/stagiaires/actions";
import { traineeHref } from "../../parcours/stagiaires/query";
import type { DialogControl } from "./dialogControl";

/** « Suivre jusqu'au PSE »: opens her track, or takes the former one up again, then shows it. */
export function FollowToPseDialog({
  person,
  control: { onCloseAutoFocus, ...control },
}: {
  person: { id: string; ref: string; name: string };
  control: DialogControl;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useFormAction<null>();
  return (
    <Dialog {...control}>
      <DialogContent
        title="Suivre jusqu'au PSE"
        description={`${person.name} rejoint les stagiaires. Tu pourras suivre son tronc commun, son matériel, son poste et son PSE.`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex flex-col gap-4">
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Fermer</Button>
            </DialogClose>
            <Button
              loading={pending}
              onClick={() => {
                run(() => startTrackAction({ personId: person.id }), {
                  onSuccess: () => {
                    router.push(traineeHref(person.ref));
                  },
                });
              }}
            >
              Suivre
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
