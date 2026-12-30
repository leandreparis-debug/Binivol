"use client";

import { useId, useState } from "react";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { SearchInput } from "@/components/ui/Field";
import {
  type EntryPerson,
  hintOf,
  ignoreEnter,
  Message,
  nameOf,
  searchPeople,
  useReload,
} from "./formTools";
import { useBoard } from "./RegisterBoard";
import { useGroupEntry, WarningsBox } from "./TrainingForms";

/** Somebody who may be registered; `blocked`: listed with the reason, without a button. */
export interface Proposed {
  id: string;
  name: string;
  why: string;
  blocked: boolean;
}

/** Found at once, at most: a longer name finds the others. */
const FOUND_MAX = 5;

/** « Inscrire une personne »: those who wait for this training, or anybody by her name. */
export function RegisterHere({
  date,
  waiting,
  people,
  present,
  pse,
  limitReached,
}: {
  /** `sessionId`: null for an imported day without a page. `start`: `AAAA-MM-JJ`. */
  date: { sessionId: string | null; referenceId: string; start: string };
  waiting: readonly Proposed[];
  people: readonly EntryPerson[];
  /** References of the people on this date. */
  present: readonly string[];
  /** A date of the PSE: who is not ready cannot be registered. */
  pse: boolean;
  /** The server cut the list: some people are not offered. */
  limitReached: boolean;
}) {
  const board = useBoard();
  const titleId = useId();
  const entry = useGroupEntry();
  const [query, setQuery] = useState("");
  /** Whose button was used: what the server answers is shown under her name. */
  const [asked, setAsked] = useState<string | null>(null);
  const refused = entry.message?.tone === "danger" ? entry.message : null;
  const form = useRefusalFocus(refused, !entry.pending);
  const reset = () => {
    setAsked(null);
    entry.reset();
  };
  const { reload, reloading } = useReload(() => {
    reset();
    board.announce("La page est à jour.");
    board.focus();
  });

  const searching = query.trim() !== "";
  const matches = searching ? searchPeople(people, query) : [];
  const found = matches.slice(0, FOUND_MAX).map((p): Proposed => {
    const here = present.includes(p.ref);
    return {
      id: p.id,
      name: nameOf(p),
      why: here ? "Déjà sur cette date" : hintOf(p, people, pse),
      blocked: here || (pse && p.pseMissing !== undefined),
    };
  });
  const shown = searching ? found : waiting;

  const register = (person: Proposed) => {
    if (entry.pending) return;
    if (asked !== person.id) entry.reset();
    setAsked(person.id);
    board.announce("");
    entry.submit(
      {
        referenceId: date.referenceId,
        result: "REGISTERED",
        personIds: [person.id],
        sessionId: date.sessionId,
        // A date with its page gives its own day.
        seenDate: date.sessionId ? date.start : null,
        date: date.sessionId ? "" : date.start,
      },
      () => {
        reset();
        setQuery("");
        board.announce(`Inscription enregistrée pour ${person.name}.`);
        board.focus();
      },
    );
  };

  return (
    <form
      ref={form}
      noValidate
      aria-labelledby={titleId}
      className="flex flex-col gap-3 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h3 id={titleId} className="text-body font-semibold text-ink">
        Inscrire une personne
      </h3>
      <SearchInput
        aria-label="Chercher un nom"
        placeholder="Chercher un nom"
        value={query}
        onKeyDown={ignoreEnter}
        onChange={(event) => {
          setQuery(event.target.value);
          reset();
        }}
      />
      {searching && limitReached && (
        <p className="text-small">
          La liste est trop longue, la fin de l&apos;alphabet manque. Pour ces personnes, ouvre leur
          fiche, puis « Ajouter une formation ».
        </p>
      )}
      {searching && matches.length === 0 && <p>Personne à ce nom.</p>}
      {shown.length > 0 && (
        <div>
          <p className="text-small">{searching ? "Dans l'annuaire" : "À inscrire"}</p>
          <ul className="flex flex-col divide-y divide-line">
            {shown.map((person) => (
              <li key={person.id} className="flex flex-col gap-2 py-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-h-11 min-w-0 flex-col justify-center">
                    <span className="font-semibold wrap-anywhere">{person.name}</span>
                    {person.why && <span className="text-small wrap-anywhere">{person.why}</span>}
                  </span>
                  {!person.blocked && !(entry.warnings && asked === person.id) && (
                    <Button
                      size="sm"
                      variant="soft"
                      aria-label={`Inscrire ${person.name}`}
                      loading={entry.pending && asked === person.id}
                      onClick={() => {
                        register(person);
                      }}
                    >
                      Inscrire
                    </Button>
                  )}
                </div>
                {asked === person.id && (
                  <>
                    {entry.warnings && (
                      <WarningsBox
                        warnings={entry.warnings.list}
                        pending={entry.pending}
                        onAccept={() => {
                          register(person);
                        }}
                      />
                    )}
                    <Message feedback={refused} reload={reload} reloading={reloading} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {matches.length > FOUND_MAX && (
        <p className="text-small">D&apos;autres personnes portent ce nom. Écris-le en entier.</p>
      )}
    </form>
  );
}
