"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { formatMissionWhen } from "@/lib/missions";
import { Message, useFocusAfter, useReload } from "../../formations/formTools";
import { placeTraineeAction } from "./actions";

export interface ComingPost {
  id: string;
  name: string;
  date: Date;
  startTime: string | null;
  endTime: string | null;
  place: string | null;
}

/** « Choisir un poste »: puts her on a coming post as a trainee, or leads to a new mission. */
export function PostDialog({
  personId,
  personRef,
  name,
  posts,
  label = "Choisir un poste",
}: {
  personId: string;
  personRef: string;
  name: string;
  posts: ComingPost[];
  /** Text of the button that opens it. */
  label?: "Choisir un poste" | "Placer";
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const { pending, feedback, run, reset } = useFormAction<null>();
  const { reload, reloading } = useReload(reset);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          size="sm"
          aria-label={`${label === "Placer" ? "Placer sur un poste" : label}, ${name}`}
        >
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Choisir un poste"
        description={`${name}, comme stagiaire.`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex flex-col gap-4">
          {posts.length === 0 ? (
            <p>Aucun poste à venir.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line border-y border-line">
              {posts.map((post) => {
                const start = formatMissionWhen(post);
                return (
                  <li key={post.id} className="flex items-center justify-between gap-3 py-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="font-semibold">{start}</span>
                      <span className="text-small wrap-anywhere">
                        {[post.name, post.place].filter(Boolean).join(", ")}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="soft"
                      className="shrink-0"
                      aria-label={`Choisir ${post.name}, ${start}`}
                      loading={pending && chosen === post.id}
                      disabled={pending}
                      onClick={() => {
                        setChosen(post.id);
                        run(() => placeTraineeAction({ personId, missionId: post.id }), {
                          onSuccess: () => {
                            markSaved();
                            setOpen(false);
                          },
                        });
                      }}
                    >
                      Choisir
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <Message feedback={feedback} reload={reload} reloading={reloading} />
          <Button asChild variant="outline" className="self-start">
            <Link href={`/benevoles/missions/nouvelle?personne=${personRef}`}>Une autre date</Link>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
