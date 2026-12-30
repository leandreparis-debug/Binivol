"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { AlertTriangle, XCircle } from "lucide-react";
import { type FormFeedback, guarded } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, fieldErrorClasses, Input, Select, Textarea } from "@/components/ui/Field";
import type { TrainingResult } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { TRAINING_RESULT_LABELS } from "@/lib/labels";
import type { ActionResult } from "@/server/actions/defineAction";
import type { GroupEntryResult } from "@/server/services/trainings";
import type { Warning } from "@/server/warnings";
import { cancelRecordAction, recordGroupAction, setResultsAction } from "./actions";
import { isPending, resultText } from "./dateText";
import {
  chosenIds,
  type EntryPerson,
  get,
  ignoreEnter,
  Message,
  PeopleChoice,
  peopleError,
  peopleText,
  refusal,
  useFieldsAction,
  useFocusAfter,
  useReload,
} from "./formTools";
import { useBoard } from "./RegisterBoard";

export interface TrainingOption {
  id: string;
  code: string;
  label: string;
  /** A PSE: people not ready for it cannot be registered. */
  pse?: boolean;
}

/** Warnings shown before saving, with « Enregistrer quand même ». */
export function WarningsBox({
  warnings,
  pending,
  onAccept,
}: {
  warnings: Warning[];
  pending: boolean;
  onAccept: () => void;
}) {
  // It takes the place of the button used: the focus must not be lost.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="alert"
      className="flex flex-col gap-3 rounded-inner bg-warn-soft p-4 focus-ring"
      data-testid="warnings"
    >
      <p className="flex items-center gap-2 text-small font-medium text-warn-ink">
        <AlertTriangle className="size-4" aria-hidden="true" />
        {warnings.length === 1 ? "Un avertissement" : `${String(warnings.length)} avertissements`} :
        rien n&apos;est bloqué, vérifie avant d&apos;enregistrer.
      </p>
      <ul className="list-disc pl-5 text-small text-ink">
        {warnings.map((w, i) => (
          <li key={`${w.code}-${w.personId ?? ""}-${String(i)}`}>{w.message}</li>
        ))}
      </ul>
      <Button className="self-start" loading={pending} onClick={onAccept}>
        Enregistrer quand même
      </Button>
    </div>
  );
}

/** Runs a group entry: first the warnings, then the save once accepted. */
export function useGroupEntry(
  action: (input: unknown) => Promise<ActionResult<GroupEntryResult>> = recordGroupAction,
  savedText = (n: number) => `${n} ligne${n > 1 ? "s" : ""} enregistrée${n > 1 ? "s" : ""}.`,
) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [warnings, setWarnings] = useState<{ list: Warning[]; key: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const submit = (input: Record<string, unknown>, onSaved?: () => void) => {
    setMessage(null);
    start(async () => {
      const result = await guarded(() =>
        action({ ...input, acceptedWarnings: warnings?.key ?? null }),
      );
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      setErrors({});
      if (!result.data.saved) {
        setWarnings({ list: result.data.warnings, key: result.data.warningsKey });
        return;
      }
      setWarnings(null);
      setMessage({ tone: "ok", text: savedText(result.data.recordIds.length) });
      onSaved?.();
      router.refresh();
    });
  };
  return {
    pending,
    warnings,
    message,
    errorOf: (k: string) => errors[k]?.[0],
    submit,
    /** A refusal found before sending. */
    refuse: (text: string) => {
      setMessage({ tone: "danger", text });
    },
    reset: () => {
      setWarnings(null);
      setMessage(null);
    },
  };
}

/** « Annuler la ligne », with a reason: never deleted, traced. */
export function CancelDialog({
  id,
  label,
  seen,
  remove,
}: {
  id: string;
  /** The training, its day, and the person when the page does not say who. */
  label: string;
  /** What the page shows: the line is left alone if it changed since. */
  seen: { result: TrainingResult; date: string | null };
  /** Beside the list of dates: « Retirer », with the name of the person. */
  remove?: string;
}) {
  const board = useBoard();
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = feedback ?? note;
  const form = useRefusalFocus(message, !pending);
  // What the page showed when the window opened: a line that changed since is left alone.
  const [asSeen, setAsSeen] = useState(seen);
  const { reload, reloading } = useReload(() => {
    reset();
    setAsSeen(seen);
    setNote({ tone: "ok", text: "La page est à jour. Vérifie avant d'enregistrer." });
  });
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const title = remove ? "Retirer une personne" : "Annuler la ligne";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setAsSeen(seen);
        else {
          reset();
          setNote(null);
        }
      }}
    >
      <DialogTrigger asChild>
        {remove ? (
          <Button
            ref={trigger}
            variant="ghost"
            size="sm"
            aria-label={`Retirer ${remove}`}
            className="underline underline-offset-4"
          >
            Retirer
          </Button>
        ) : (
          <Button
            ref={trigger}
            variant="ghost"
            aria-label={`${title} ${label}`}
            leftIcon={<XCircle aria-hidden="true" />}
          >
            Annuler
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={title} description={label} onCloseAutoFocus={onCloseAutoFocus}>
        <form
          ref={form}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = get(new FormData(event.currentTarget), "reason");
            setNote(null);
            const { result: seenResult, date: seenDate } = asSeen;
            run(() => cancelRecordAction({ id, reason, seenResult, seenDate }), {
              onSuccess: () => {
                if (remove) board.announce(`Inscription retirée pour ${remove}.`);
                markSaved();
                setOpen(false);
              },
            });
          }}
        >
          <Field label="Motif" htmlFor={`cancel-${id}`} error={errorOf("reason")} required>
            <Textarea
              id={`cancel-${id}`}
              name="reason"
              rows={3}
              maxLength={500}
              onChange={() => {
                corrected("reason");
              }}
            />
          </Field>
          <Message feedback={message} reload={reload} reloading={reloading} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              {title}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const RESULTS = ["PASSED", "FAILED", "ABSENT", "TO_CONFIRM", "REGISTERED"] as const;

/** The day proposed for an obtention: the last day of the training, today at most. */
const obtentionDay = (last: string, today: string) => (last > today ? today : last);

/** Why this obtention date cannot be sent, or null. */
const obtentionError = (date: string, today: string) =>
  !date
    ? "Indique la date d'obtention."
    : date > today
      ? "La date d'obtention ne peut pas être dans le futur."
      : null;

/**
 * On the page of a date: the people to register (search, boxes). Another
 * result than « inscrit » is offered only once the day has come.
 */
export function GroupEntryForm({
  referenceId,
  people,
  sessionId,
  date,
  limitReached = false,
  pse = false,
}: {
  referenceId: string;
  people: EntryPerson[];
  /** The server cut the list of people. */
  limitReached?: boolean;
  sessionId: string;
  /** First and last day of the date, and Paris day (`AAAA-MM-JJ`). */
  date: { start: string; last: string; today: string; dayCame: boolean };
  /** A date of the PSE. */
  pse?: boolean;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Null: the day proposed, which follows the page. */
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const [result, setResult] = useState("REGISTERED");
  const obtained = typedDate ?? obtentionDay(date.last, date.today);
  const registering = result === "REGISTERED";
  const day = formatDate(date.start);
  const entry = useGroupEntry(
    recordGroupAction,
    registering
      ? (n) => `${peopleText(n)} inscrite${n > 1 ? "s" : ""} le ${day}.`
      : (n) => `${resultsText(n)} enregistré${n > 1 ? "s" : ""}, date du ${day}.`,
  );
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = entry.message ?? note;
  const form = useRefusalFocus(message, !entry.pending);
  const { reload, reloading } = useReload(() => {
    entry.reset();
    setNote({
      tone: "ok",
      text: `La date est maintenant le ${day}. Vérifie avant d'enregistrer.`,
    });
  });
  // The server takes the day of the date: only an obtention may have another one.
  const showDate = result === "PASSED";
  // Somebody else may have registered them meanwhile: only the people offered count.
  const chosen = chosenIds(people, selected, pse && registering);
  const input = () => ({
    referenceId,
    date: showDate ? obtained : "",
    result,
    personIds: chosen,
    sessionId,
    seenDate: date.start,
  });
  const edited = () => {
    setWrong({});
    setNote(null);
    entry.reset();
  };
  const errorOf = (key: string) => wrong[key]?.[0] ?? entry.errorOf(key);
  const save = () => {
    if (entry.pending) return;
    const refused = refusal({
      date: showDate ? obtentionError(obtained, date.today) : null,
      personIds: peopleError(chosen.length),
    });
    if (refused && !refused.ok) {
      setWrong(refused.fieldErrors ?? {});
      entry.refuse(refused.error);
      return;
    }
    setWrong({});
    setNote(null);
    entry.submit(input(), () => {
      setSelected(new Set());
    });
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-5", aboveStickyBar(true))}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {date.dayCame && (
        <div className="grid gap-3 sm:grid-cols-3">
          {showDate && (
            <Field label="Date d'obtention" htmlFor="ge-date" error={errorOf("date")} required>
              <Input
                id="ge-date"
                type="date"
                max={date.today}
                value={obtained}
                onKeyDown={ignoreEnter}
                onChange={(e) => {
                  setTypedDate(e.target.value);
                  edited();
                }}
              />
            </Field>
          )}
          <Field label="Résultat" htmlFor="ge-result" error={errorOf("result")} required>
            <Select
              id="ge-result"
              value={result}
              onChange={(e) => {
                setResult(e.target.value);
                edited();
              }}
            >
              {(["REGISTERED", "PASSED", "FAILED", "ABSENT", "TO_CONFIRM"] as const).map((r) => (
                <option key={r} value={r}>
                  {TRAINING_RESULT_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      <PeopleChoice
        legend="Personnes"
        limitReached={limitReached}
        pse={pse && registering}
        people={people}
        selected={new Set(chosen)}
        onChange={(next) => {
          setSelected(next);
          edited();
        }}
        error={errorOf("personIds")}
      />
      <StickyBar floating={chosen.length > 0 && !entry.warnings}>
        {entry.warnings && (
          <WarningsBox warnings={entry.warnings.list} pending={entry.pending} onAccept={save} />
        )}
        <Message feedback={message} reload={reload} reloading={reloading} />
        {!entry.warnings && (
          <Button className="w-full" loading={entry.pending} onClick={save}>
            {!registering
              ? "Vérifier et enregistrer"
              : chosen.length === 0
                ? "Inscrire"
                : `Inscrire ${peopleText(chosen.length)} le ${day}`}
          </Button>
        )}
      </StickyBar>
    </form>
  );
}

const resultsText = (n: number) => `${n} résultat${n > 1 ? "s" : ""}`;

/**
 * Results of the people of a date, in bulk. No result is proposed, and each
 * line says whether its own is saved. Enter never saves the list.
 */
export function ResultsForm({
  lines,
  start,
  day,
  today,
}: {
  lines: { id: string; name: string; result: TrainingResult }[];
  /** First and last day of the training, and Paris day (`AAAA-MM-JJ`). */
  start: string;
  day: string;
  today: string;
}) {
  /** The people ticked, each with the result and the day shown at that moment. */
  const [selected, setSelected] = useState<
    ReadonlyMap<string, { name: string; seenResult: TrainingResult; seenDate: string }>
  >(new Map());
  const [result, setResult] = useState("");
  /** Null: the day proposed, which follows the page. */
  const [typedDate, setDate] = useState<string | null>(null);
  const date = typedDate ?? obtentionDay(day, today);
  const [note, setNote] = useState<FormFeedback | null>(null);
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<{
    updated: number;
  }>();
  const message = note ?? feedback;
  const form = useRefusalFocus(message, !pending);
  const errorId = useId();
  const { reload, reloading } = useReload(() => {
    reset();
    setNote(
      (now) => now ?? { tone: "ok", text: "La liste est à jour. Vérifie avant d'enregistrer." },
    );
  });
  // A line which changed since it was ticked is no longer the one chosen: said, never silent.
  const changed = [...selected].filter(
    ([id, seen]) =>
      seen.seenDate !== start || lines.find((l) => l.id === id)?.result !== seen.seenResult,
  );
  if (changed.length > 0) {
    const gone = new Set(changed.map(([id]) => id));
    setSelected(new Map([...selected].filter(([id]) => !gone.has(id))));
    setNote({
      tone: "ok",
      text: `Changé entre-temps, donc plus coché : ${changed.map(([, s]) => s.name).join(", ")}.`,
    });
  }
  const chosen = lines.filter((l) => selected.has(l.id));
  const replaced = chosen.filter((l) => !isPending(l.result)).length;
  const results = start > today ? RESULTS.filter((r) => r !== "FAILED" && r !== "ABSENT") : RESULTS;
  const change = (key: string) => {
    setNote(null);
    corrected(key);
    if (feedback?.tone === "ok") reset();
  };
  const save = () => {
    if (pending) return;
    setNote(null);
    run(
      async () => {
        const refused = refusal({
          lines: chosen.length === 0 ? "Coche au moins une personne." : null,
          result: result ? null : "Choisis un résultat.",
          date: result === "PASSED" ? obtentionError(date, today) : null,
        });
        return (
          refused ??
          (await setResultsAction({
            lines: [...selected].map(([id, { seenResult, seenDate }]) => ({
              id,
              seenResult,
              seenDate,
            })),
            result,
            date: result === "PASSED" ? date : "",
          }))
        );
      },
      {
        onSuccess: ({ updated }) => {
          const missing = chosen.length - updated;
          setNote({
            tone: "ok",
            text: `${resultsText(updated)} enregistré${updated > 1 ? "s" : ""}.${
              missing > 0
                ? ` ${peopleText(missing)} n'étai${missing > 1 ? "en" : ""}t plus sur la liste.`
                : ""
            }`,
          });
          setSelected(new Map());
          setResult("");
        },
      },
    );
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveStickyBar(true))}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <fieldset className="min-w-0">
        <legend className="mb-1 text-small font-medium text-ink">
          Personnes ({chosen.length} cochée{chosen.length > 1 ? "s" : ""})
        </legend>
        <ul className="flex flex-col gap-1">
          {lines.map((l, i) => (
            <li key={l.id}>
              <Checkbox
                checked={selected.has(l.id)}
                label={l.name}
                hint={
                  isPending(l.result)
                    ? resultText(l.result, true)
                    : `Enregistré : ${TRAINING_RESULT_LABELS[l.result]}`
                }
                data-wrong={errorOf("lines") && i === 0 ? true : undefined}
                aria-describedby={errorOf("lines") && i === 0 ? errorId : undefined}
                onKeyDown={ignoreEnter}
                onChange={(e) => {
                  const next = new Map(selected);
                  if (e.target.checked)
                    next.set(l.id, { name: l.name, seenResult: l.result, seenDate: start });
                  else next.delete(l.id);
                  setSelected(next);
                  change("lines");
                }}
              />
            </li>
          ))}
        </ul>
        {errorOf("lines") && (
          <p id={errorId} role="alert" className={fieldErrorClasses}>
            {errorOf("lines")}
          </p>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Résultat" htmlFor="rs-result" error={errorOf("result")} required>
          <Select
            id="rs-result"
            value={result}
            onChange={(e) => {
              setResult(e.target.value);
              change("result");
            }}
          >
            <option value="">Choisir</option>
            {results.map((r) => (
              <option key={r} value={r}>
                {TRAINING_RESULT_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        {result === "PASSED" && (
          <Field label="Date d'obtention" htmlFor="rs-date" error={errorOf("date")} required>
            <Input
              id="rs-date"
              type="date"
              max={today}
              value={date}
              onKeyDown={ignoreEnter}
              onChange={(e) => {
                setDate(e.target.value);
                change("date");
              }}
            />
          </Field>
        )}
      </div>
      {replaced > 0 && (
        <p className="rounded-inner bg-warn-soft px-3 py-2 text-small text-ink">
          {resultsText(replaced)} déjà enregistré
          {replaced > 1 ? "s seront remplacés" : " sera remplacé"}.
        </p>
      )}
      <StickyBar floating={chosen.length > 0}>
        <Message feedback={message} reload={reload} reloading={reloading} />
        <Button className="w-full" loading={pending} onClick={save}>
          {chosen.length === 0
            ? "Enregistrer les résultats"
            : `Enregistrer pour ${peopleText(chosen.length)}`}
        </Button>
      </StickyBar>
    </form>
  );
}
