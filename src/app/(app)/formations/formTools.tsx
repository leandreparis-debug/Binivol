"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { FormMessage, type FormFeedback, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { fieldErrorClasses, SearchInput } from "@/components/ui/Field";
import { PERSON_STATUS_LABELS } from "@/lib/labels";
import type { ActionResult } from "@/server/actions/defineAction";
import type { PseBlock } from "@/server/trainees";
import { pseMissingText } from "./dateText";

/** Most people registered at once (`groupEntrySchema`). */
const GROUP_MAX = 60;

/** A refusal found before sending, shown like one of the server; null when nothing is wrong. */
export function refusal(fieldErrors: Record<string, string | null>): ActionResult<never> | null {
  const wrong = Object.entries(fieldErrors).flatMap(([k, v]): [string, string[]][] =>
    v ? [[k, [v]]] : [],
  );
  return wrong.length === 0
    ? null
    : { ok: false, error: "Rien n'est enregistré.", fieldErrors: Object.fromEntries(wrong) };
}

/**
 * `useFormAction` for a form with fields: the error of a field goes away as
 * soon as it is corrected (`corrected`).
 */
export function useFieldsAction<T>() {
  const { run, errorOf, ...action } = useFormAction<T>();
  const [right, setRight] = useState<ReadonlySet<string>>(new Set());
  return {
    ...action,
    errorOf: (key: string) => (right.has(key) ? undefined : errorOf(key)),
    corrected: (...keys: string[]) => {
      setRight((now) => new Set([...now, ...keys]));
    },
    run: (call: () => Promise<ActionResult<T>>, options?: Parameters<typeof run>[1]) => {
      run(async () => {
        const result = await call();
        setRight(new Set());
        return result;
      }, options);
    },
  };
}

/** « Recharger » after a refusal: `onReloaded` runs once the new page is there. */
export function useReload(onReloaded: () => void) {
  const router = useRouter();
  const [reloading, start] = useTransition();
  const asked = useRef(false);
  const latest = useRef(onReloaded);
  useEffect(() => {
    latest.current = onReloaded;
  });
  useEffect(() => {
    if (reloading || !asked.current) return;
    asked.current = false;
    latest.current();
  }, [reloading]);
  return {
    reloading,
    reload: () => {
      asked.current = true;
      start(() => {
        router.refresh();
      });
    },
  };
}

/** The message of a form, with « Recharger » when the page is not up to date. */
export function Message({
  feedback,
  reload,
  reloading,
}: {
  feedback: FormFeedback | null;
  reload: () => void;
  reloading: boolean;
}) {
  return (
    <>
      <FormMessage feedback={feedback} />
      {feedback?.tone === "danger" && /recharge la page/i.test(feedback.text) && (
        <Button variant="outline" className="self-start" loading={reloading} onClick={reload}>
          Recharger
        </Button>
      )}
    </>
  );
}

/**
 * For a dialog whose button goes away once it is saved: the focus then stays
 * on the block around it (`data-focus-after`, with `tabIndex={-1}`).
 */
export function useFocusAfter() {
  const trigger = useRef<HTMLButtonElement>(null);
  const saved = useRef(false);
  return {
    trigger,
    markSaved: () => {
      saved.current = true;
    },
    onCloseAutoFocus: (event: Event) => {
      const block = saved.current && trigger.current?.closest<HTMLElement>("[data-focus-after]");
      saved.current = false;
      if (!block) return;
      event.preventDefault();
      // The block may be taller than the screen: the page stays where it is.
      block.focus({ preventScroll: true });
    },
  };
}

/** `onKeyDown` of a field: Enter never saves the form around, only its button does. */
export const ignoreEnter = (event: React.KeyboardEvent) => {
  if (event.key === "Enter") event.preventDefault();
};

export interface EntryPerson {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  /** Shown instead of the last name. */
  usageName?: string | null;
  status: string;
  /** What she misses before the PSE: she cannot be registered for it yet. */
  pseMissing?: PseBlock["missing"];
}

/** The people ticked, among those offered now; `pse`: registering for the PSE. */
export const chosenIds = (
  people: readonly EntryPerson[],
  selected: ReadonlySet<string>,
  pse: boolean,
) => people.filter((p) => selected.has(p.id) && !(pse && p.pseMissing)).map((p) => p.id);

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
export const nameOf = (p: EntryPerson) => `${p.firstName} ${p.usageName ?? p.lastName}`;

function homonymsOf(people: readonly EntryPerson[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const name of people.map(nameOf)) (seen.has(name) ? twice : seen).add(name);
  return twice;
}

/** The people whose names (usage name, last name) or reference hold every word typed, without case nor accents. */
export function searchPeople<P extends EntryPerson>(people: readonly P[], query: string): P[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return people.filter((p) => {
    const text = fold(`${nameOf(p)} ${p.lastName} ${p.ref}`);
    return words.every((word) => text.includes(word));
  });
}

/** Under a name: which homonym, her status, what she misses before the PSE. */
const hintWith = (homonyms: ReadonlySet<string>, p: EntryPerson, pse: boolean) =>
  [
    homonyms.has(nameOf(p)) && p.ref,
    p.status !== "ACTIVE" && PERSON_STATUS_LABELS[p.status as keyof typeof PERSON_STATUS_LABELS],
    pse && p.pseMissing && pseMissingText(p.pseMissing),
  ]
    .filter(Boolean)
    .join(", ");
export const hintOf = (p: EntryPerson, people: readonly EntryPerson[], pse: boolean) =>
  hintWith(homonymsOf(people), p, pse);

/** Search and boxes to choose people. The choice survives a new search. */
export function PeopleChoice({
  legend,
  people,
  selected,
  onChange,
  error,
  limitReached = false,
  pse = false,
}: {
  legend: string;
  people: readonly EntryPerson[];
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
  error?: string | undefined;
  /** The server cut the list: some people are not offered. */
  limitReached?: boolean;
  /** Registering for the PSE: who is not ready cannot be ticked. */
  pse?: boolean;
}) {
  const errorId = useId();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => searchPeople(people, query), [people, query]);
  const homonyms = useMemo(() => homonymsOf(people), [people]);
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-small font-medium text-ink">
        {legend} ({selected.size} cochée{selected.size > 1 ? "s" : ""})
      </legend>
      {limitReached && (
        <p className="rounded-inner bg-warn-soft px-3 py-2 text-small text-ink">
          La liste est trop longue, la fin de l'alphabet manque. Pour ces personnes, ouvre leur
          fiche, puis « Ajouter une formation ».
        </p>
      )}
      <SearchInput
        aria-label="Chercher un nom"
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        placeholder="Chercher un nom"
        value={query}
        onKeyDown={ignoreEnter}
        onChange={(e) => {
          setQuery(e.target.value);
        }}
      />
      {error && (
        <p id={errorId} role="alert" className={fieldErrorClasses}>
          {error}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-body text-ink">Personne à ce nom.</p>
      ) : (
        <ul
          className="relative grid max-h-96 gap-1 overflow-y-auto sm:grid-cols-2"
          data-testid="group-people"
        >
          {shown.map((p) => (
            <li key={p.id}>
              <Checkbox
                checked={selected.has(p.id)}
                label={nameOf(p)}
                hint={hintWith(homonyms, p, pse)}
                disabled={pse && p.pseMissing !== undefined}
                onKeyDown={ignoreEnter}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(p.id);
                  else next.delete(p.id);
                  onChange(next);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

/** Why this choice of people cannot be sent, or null. */
export function peopleError(count: number): string | null {
  if (count === 0) return "Choisis au moins une personne.";
  return count > GROUP_MAX ? `${GROUP_MAX} personnes au plus à la fois.` : null;
}

export const peopleText = (n: number) => `${n} personne${n > 1 ? "s" : ""}`;

export const get = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
