"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { formatLongDate } from "@/lib/dates";
import { COMMENT_MAX } from "@/lib/journalForms";
import { JOURNAL_FIELD_ID } from "@/lib/personTabs";
import type { JournalEntry } from "@/server/services/journal";
import { addCommentAction, archiveCommentAction } from "./journalActions";

function AddComment({ personId }: { personId: string }) {
  const { pending, feedback, errorOf, run } = useFormAction<{ id: string }>();
  const form = useRefusalFocus(feedback, !pending);
  const [body, setBody] = useState("");
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        run(() => addCommentAction({ personId, body }), {
          success: "Commentaire ajouté.",
          onSuccess: () => {
            setBody("");
          },
        });
      }}
    >
      <Field
        label="Ajouter un commentaire"
        htmlFor={JOURNAL_FIELD_ID}
        hint="Pas d'information de santé ni de casier judiciaire. N'écris pas le nom d'une autre personne."
        error={errorOf("body")}
      >
        <Textarea
          id={JOURNAL_FIELD_ID}
          rows={3}
          maxLength={COMMENT_MAX}
          value={body}
          // Its label stays in view when « Écrire dans le journal » leads here.
          className="scroll-mt-16"
          onChange={(event) => {
            setBody(event.target.value);
          }}
        />
      </Field>
      <FormMessage feedback={feedback} />
      <Button type="submit" loading={pending} className="self-start">
        Ajouter
      </Button>
    </form>
  );
}

/** « Retirer », after a confirmation. The line goes away with its button: the focus goes to the list. */
function TakeOff({ id, day, onDone }: { id: string; day: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const done = useRef(false);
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
        <Button variant="ghost" size="sm" aria-label={`Retirer le commentaire du ${day}`}>
          Retirer
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Retirer ce commentaire ?"
        description="Il disparaît du journal. Son texte reste dans l'export des données de la personne."
        onCloseAutoFocus={(event) => {
          if (!done.current) return;
          event.preventDefault();
          onDone();
        }}
      >
        <FormMessage feedback={feedback} />
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Annuler</Button>
          </DialogClose>
          <Button
            loading={pending}
            onClick={() => {
              run(() => archiveCommentAction({ commentId: id }), {
                onSuccess: () => {
                  done.current = true;
                  setOpen(false);
                },
              });
            }}
          >
            Retirer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const linkClasses =
  "inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring";

/**
 * Journal of a person: a field to add a dated and signed comment, then the
 * latest ones. Above, the undated note of her page, which is another text.
 */
export function JournalCard({
  personId,
  note,
  entries,
  total,
  moreHref,
  followUpHref,
}: {
  personId: string;
  note: string | null;
  entries: JournalEntry[];
  /** Live comments in all, shown or not. */
  total: number;
  /** Address showing them all, for « Voir plus ». */
  moreHref?: string | undefined;
  /** Where the reports of the follow-up points are. */
  followUpHref?: string | undefined;
}) {
  const title = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Comments shown when « Voir plus » was pressed: the link goes away, the focus goes to the next one. */
  const shownBefore = useRef<number | null>(null);
  useEffect(() => {
    if (shownBefore.current === null || entries.length <= shownBefore.current) return;
    const first = list.current?.children[shownBefore.current]?.firstElementChild;
    shownBefore.current = null;
    if (first instanceof HTMLElement) first.focus();
  }, [entries.length]);
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">
          <span ref={title} tabIndex={-1} className="rounded-inner focus-ring">
            Journal
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {note && (
          <div className="flex flex-col gap-1 rounded-inner bg-band p-4">
            <h3 className="text-small font-semibold">Note de la fiche</h3>
            <p className="wrap-anywhere whitespace-pre-line">{note}</p>
          </div>
        )}
        <AddComment personId={personId} />
        {entries.length === 0 ? (
          <p>Aucun commentaire pour l&apos;instant.</p>
        ) : (
          <ul ref={list} className="flex flex-col divide-y divide-line border-t border-line">
            {entries.map((entry) => {
              const day = formatLongDate(entry.at);
              return (
                <li key={entry.id} className="py-3">
                  <div tabIndex={-1} className="flex flex-col gap-1 rounded-inner focus-ring">
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <p className="text-small font-semibold">
                        {entry.author}, {day}
                      </p>
                      <TakeOff id={entry.id} day={day} onDone={() => title.current?.focus()} />
                    </div>
                    <p className="wrap-anywhere whitespace-pre-line">{entry.body}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {entries.length > 0 && total > entries.length && (
          <p className="text-small">
            {entries.length === 1 ? "Le dernier" : `Les ${String(entries.length)} derniers`} sur{" "}
            {total} commentaires.
          </p>
        )}
        {(followUpHref ?? (moreHref && total > entries.length)) && (
          <p className="flex flex-wrap gap-x-5">
            {moreHref && total > entries.length && (
              <Link
                href={moreHref}
                scroll={false}
                className={linkClasses}
                onClick={() => {
                  shownBefore.current = entries.length;
                }}
              >
                Voir plus
              </Link>
            )}
            {followUpHref && (
              <Link href={followUpHref} className={linkClasses}>
                Voir les points de suivi
              </Link>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
