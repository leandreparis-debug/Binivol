"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { FormMessage, type FormFeedback, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { fieldErrorClasses, SearchInput } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { PERSON_STATUS_LABELS } from "@/lib/labels";
import type { ActionResult } from "@/server/actions/defineAction";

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

/** When the call itself fails (network), the form stays as it is, with a message. */
export async function guarded<T>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await call();
  } catch (error) {
    // A redirect or a 404 asked by the action: Next handles them.
    unstable_rethrow(error);
    return {
      ok: false,
      error: "Connexion perdue. On ne sait pas si c'est enregistré. Vérifie avant de recommencer.",
    };
  }
}

/**
 * After a refusal, the focus goes to the first wrong field of the form, or to
 * its message (inside `data-message`). After a success, to the message when
 * the button used is gone. `ready`: false while the form is sending.
 */
export function useMessageFocus(feedback: FormFeedback | null, ready: boolean) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!feedback || !ready) return;
    const message = form.current?.querySelector<HTMLElement>("[data-message] > *");
    message?.setAttribute("tabindex", "-1");
    if (feedback.tone === "danger") {
      const wrong = form.current?.querySelector<HTMLElement>(
        ":is(input, select, textarea)[aria-invalid=true], [data-wrong=true]",
      );
      (wrong ?? message)?.focus();
    } else if (document.activeElement === document.body) message?.focus();
  }, [feedback, ready]);
  return form;
}

/**
 * `useFormAction` for a form with fields: the error of a field goes away as
 * soon as it is corrected (`corrected`), and a lost connection keeps the form.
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
        const result = await guarded(call);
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
      <div data-message="">
        <FormMessage feedback={feedback} />
      </div>
      {feedback?.tone === "danger" && feedback.text.includes("Recharge la page") && (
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
      block.focus();
    },
  };
}

/** `onKeyDown` of a field: Enter never saves the form around, only its button does. */
export const ignoreEnter = (event: React.KeyboardEvent) => {
  if (event.key === "Enter") event.preventDefault();
};

/**
 * The button that saves a long form of a page, always in view: above the
 * floating menu, until the end of the form is reached. On a very low screen
 * (zoom at 400 %) it stays at the end of the form.
 */
export function StickyBar({
  floating,
  children,
}: {
  floating: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "z-30 mx-auto flex w-full max-w-md flex-col gap-2 rounded-panel bg-surface",
        floating &&
          "sticky bottom-[calc(84px+env(safe-area-inset-bottom))] p-2 shadow-pop lg:bottom-6 [@media(max-height:320px)]:static",
      )}
    >
      {children}
    </div>
  );
}

/** For the form around a bar: the focused control is never behind it. */
export const aboveBar = "[&_:is(a,button,input,select,textarea)]:scroll-mb-40";

/**
 * The buttons of a dialog, always in view at its bottom. It covers the
 * padding of `DialogContent`, hence the negative offsets.
 */
export function DialogBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky -bottom-6 z-20 -mx-6 -mb-6 flex flex-wrap justify-end gap-2 bg-surface px-6 pt-3 pb-6 max-sm:bottom-[calc(-1.5rem-env(safe-area-inset-bottom))] max-sm:-mx-5 max-sm:mb-[calc(-1.5rem-env(safe-area-inset-bottom))] max-sm:px-5 max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] [@media(max-height:320px)]:static">
      {children}
    </div>
  );
}

export interface EntryPerson {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  status: string;
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const nameOf = (p: EntryPerson) => `${p.firstName} ${p.lastName}`;

function homonymsOf(people: readonly EntryPerson[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const name of people.map(nameOf)) (seen.has(name) ? twice : seen).add(name);
  return twice;
}

/** Search and boxes to choose people. The choice survives a new search. */
export function PeopleChoice({
  legend,
  people,
  selected,
  onChange,
  error,
  limitReached = false,
}: {
  legend: string;
  people: readonly EntryPerson[];
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
  error?: string | undefined;
  /** The server cut the list: some people are not offered. */
  limitReached?: boolean;
}) {
  const errorId = useId();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return people.filter((p) => {
      const text = fold(`${nameOf(p)} ${p.ref}`);
      return words.every((word) => text.includes(word));
    });
  }, [people, query]);
  const homonyms = useMemo(() => homonymsOf(people), [people]);
  const hintOf = (p: EntryPerson) =>
    [
      homonyms.has(nameOf(p)) && p.ref,
      p.status !== "ACTIVE" && PERSON_STATUS_LABELS[p.status as keyof typeof PERSON_STATUS_LABELS],
    ]
      .filter(Boolean)
      .join(", ");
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
                hint={hintOf(p)}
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
