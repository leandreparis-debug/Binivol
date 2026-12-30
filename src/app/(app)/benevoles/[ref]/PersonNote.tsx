"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Field, Textarea } from "@/components/ui/Field";
import { formatLongDate } from "@/lib/dates";
import type { NoteOutcome } from "@/server/services/personNote";
import { saveNoteAction } from "./journalActions";

const TITLE = "Note de la fiche";

interface Other {
  note: string | null;
  by: string | null;
}

function whatHappened({ note, by }: Other): string {
  if (note === null) {
    return by
      ? `${by} a retiré la note pendant que tu écrivais.`
      : "La note a été retirée pendant que tu écrivais.";
  }
  return by
    ? `${by} a changé la note pendant que tu écrivais. Voici la sienne :`
    : "La note a changé pendant que tu écrivais. La voici :";
}

function NoteForm({
  personId,
  note,
  onClose,
}: {
  personId: string;
  note: string | null;
  onClose: () => void;
}) {
  const { pending, feedback, errorOf, run } = useFormAction<NoteOutcome>();
  const form = useRefusalFocus(feedback, !pending);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(note ?? "");
  /** The note this text replaces: the one on screen at the start, then the one she was told of. */
  const [seen, setSeen] = useState(note);
  /** What somebody else wrote while this one was being typed. */
  const [other, setOther] = useState<Other | null>(null);
  /** Text typed while the note was being saved: the end is not saved yet. */
  const [more, setMore] = useState(false);
  /** She wants to close a changed text: she is asked first. */
  const [leaving, setLeaving] = useState(false);
  const latest = useRef(text);
  const goOn = useRef<HTMLButtonElement>(null);
  const leavingId = useId();
  useEffect(() => {
    if (leaving) goOn.current?.focus();
  }, [leaving]);
  const leave = () => {
    if (text === (seen ?? "")) onClose();
    else setLeaving(true);
  };
  const stay = () => {
    setLeaving(false);
    field.current?.focus();
  };
  useEffect(() => {
    const end = field.current?.value.length ?? 0;
    field.current?.focus();
    field.current?.setSelectionRange(end, end);
  }, []);
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-3 rounded-inner bg-band p-4 lg:bg-white"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        setLeaving(false);
        if (text === (seen ?? "")) {
          onClose();
          return;
        }
        run(() => saveNoteAction({ personId, note: text, seen }), {
          onSuccess: (outcome) => {
            if (outcome.status === "saved") {
              if (latest.current === text) {
                onClose();
                return;
              }
              setOther(null);
              setMore(true);
              setSeen(outcome.note);
              return;
            }
            setMore(false);
            setOther(outcome);
            setSeen(outcome.note);
          },
        });
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || pending) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (leaving) stay();
          else leave();
        } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }
      }}
    >
      {other && (
        <div role="alert" className="flex flex-col gap-1 rounded-inner bg-warn-soft p-3 text-small">
          <p className="font-semibold">{whatHappened(other)}</p>
          {other.note !== null && <p className="wrap-anywhere whitespace-pre-line">{other.note}</p>}
          <p>Ton texte est toujours dans le champ. « Enregistrer » le met à la place.</p>
        </div>
      )}
      <Field
        label={TITLE}
        hint="Une seule note, en haut de la fiche. Pour garder la date de chaque remarque, écris dans le journal. Pas d'information de santé ni de casier judiciaire. N'écris pas le nom d'une autre personne."
        error={errorOf("note")}
      >
        <Textarea
          ref={field}
          rows={4}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            latest.current = event.target.value;
            setLeaving(false);
          }}
        />
      </Field>
      <FormMessage feedback={feedback} />
      {more && (
        <p role="status" className="text-small">
          La note est enregistrée. La fin de ton texte n&apos;est pas encore enregistrée.
        </p>
      )}
      {leaving ? (
        <div role="group" aria-labelledby={leavingId} className="flex flex-col gap-2">
          <p id={leavingId} className="text-small font-semibold">
            Ton texte n&apos;est pas enregistré.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={goOn} size="sm" onClick={stay}>
              Continuer à écrire
            </Button>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Effacer mon texte
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" loading={pending}>
            Enregistrer
          </Button>
          <Button variant="ghost" size="sm" disabled={pending} onClick={leave}>
            Annuler
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * The note of a person page, in its header, so on every tab: read without a
 * click, changed in place. One text without history, unlike the journal.
 */
export function PersonNote({
  personId,
  note,
  change,
}: {
  personId: string;
  note: string | null;
  /** Last change made here; null for an imported note. */
  change: { by: string | null; at: Date } | null;
}) {
  const [editing, setEditing] = useState(false);
  const titleId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  /** The saved note can arrive after the field closed: the button it replaces had the focus. */
  const awaitingNote = useRef(false);
  const hasNote = Boolean(note);
  const hadNote = useRef(hasNote);
  useEffect(() => {
    const swapped = hadNote.current !== hasNote;
    if (!editing) {
      if (wasEditing.current) {
        opener.current?.focus();
        awaitingNote.current = !swapped;
      } else if (swapped) {
        if (awaitingNote.current && document.activeElement === document.body) {
          opener.current?.focus();
        }
        awaitingNote.current = false;
      }
    }
    wasEditing.current = editing;
    hadNote.current = hasNote;
  }, [editing, hasNote]);
  const open = () => {
    setEditing(true);
  };
  if (editing) {
    return (
      <NoteForm
        personId={personId}
        note={note}
        onClose={() => {
          setEditing(false);
        }}
      />
    );
  }
  if (!note) {
    return (
      <Button ref={opener} variant="ghost" size="sm" className="-ml-4 self-start" onClick={open}>
        Ajouter une note
      </Button>
    );
  }
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col rounded-inner bg-band px-4 pt-1 pb-3 lg:bg-white"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={titleId} className="text-small font-semibold">
          {TITLE}
        </h2>
        <Button
          ref={opener}
          variant="ghost"
          size="sm"
          aria-label="Modifier la note"
          className="-mr-3 px-3 underline underline-offset-4"
          onClick={open}
        >
          Modifier
        </Button>
      </div>
      {/* A shortcut for the mouse, the button is the control. Selecting text to copy it opens nothing. */}
      <p
        className="cursor-text wrap-anywhere whitespace-pre-line"
        onClick={() => {
          if (window.getSelection()?.isCollapsed ?? true) open();
        }}
      >
        {note}
      </p>
      {change && (
        <p className="mt-1.5 text-small">
          Modifiée {change.by && `par ${change.by} `}le {formatLongDate(change.at)}
        </p>
      )}
    </section>
  );
}
