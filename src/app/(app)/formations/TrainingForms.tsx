"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { AlertTriangle, CalendarPlus, Save, XCircle } from "lucide-react";
import { type FormFeedback, FormMessage, useFormAction } from "@/components/person/useFormAction";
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
import {
  cancelRecordAction,
  cancelSessionAction,
  createSessionAction,
  recordGroupAction,
  scheduleWishAction,
  setResultsAction,
} from "./actions";
import { isPending, resultText } from "./dateText";
import {
  aboveBar,
  type EntryPerson,
  get,
  guarded,
  ignoreEnter,
  Message,
  PeopleChoice,
  peopleError,
  peopleText,
  refusal,
  StickyBar,
  useFieldsAction,
  useFocusAfter,
  useMessageFocus,
  useReload,
} from "./formTools";

export interface TrainingOption {
  id: string;
  code: string;
  label: string;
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

/** New session. */
export function NewSessionDialog({ trainings }: { trainings: TrainingOption[] }) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, run, reset } = useFormAction<{ id: string }>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button className="self-start" leftIcon={<CalendarPlus aria-hidden="true" />}>
          Nouvelle session
        </Button>
      </DialogTrigger>
      <DialogContent title="Nouvelle session">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                createSessionAction({
                  referenceId: get(f, "referenceId"),
                  startDate: get(f, "startDate"),
                  endDate: get(f, "endDate"),
                  place: get(f, "place"),
                  pegassUrl: get(f, "pegassUrl"),
                }),
              {
                onSuccess: () => {
                  setOpen(false);
                },
              },
            );
          }}
        >
          <Field label="Formation" htmlFor="ns-ref" error={errorOf("referenceId")} required>
            <Select id="ns-ref" name="referenceId">
              {trainings.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} — {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Début" htmlFor="ns-start" error={errorOf("startDate")} required>
              <Input id="ns-start" name="startDate" type="date" />
            </Field>
            <Field label="Fin" htmlFor="ns-end" error={errorOf("endDate")}>
              <Input id="ns-end" name="endDate" type="date" />
            </Field>
          </div>
          <Field label="Lieu" htmlFor="ns-place" error={errorOf("place")}>
            <Input id="ns-place" name="place" maxLength={120} />
          </Field>
          <Field label="Lien Pegass" htmlFor="ns-pegass" error={errorOf("pegassUrl")}>
            <Input id="ns-pegass" name="pegassUrl" type="url" />
          </Field>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              Créer la session
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Cancel with a reason (session or line): never deleted, traced. */
export function CancelDialog({
  id,
  what,
  label,
}: {
  id: string;
  what: "session" | "record";
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const form = useMessageFocus(feedback, !pending);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const title = what === "session" ? "Annuler la session" : "Annuler la ligne";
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
          variant="ghost"
          aria-label={`${title} ${label}`}
          leftIcon={<XCircle aria-hidden="true" />}
        >
          Annuler
        </Button>
      </DialogTrigger>
      <DialogContent title={title} description={label} onCloseAutoFocus={onCloseAutoFocus}>
        <form
          ref={form}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = get(new FormData(event.currentTarget), "reason");
            const call = what === "session" ? cancelSessionAction : cancelRecordAction;
            run(() => call({ id, reason }), {
              onSuccess: () => {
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
          <div data-message="">
            <FormMessage feedback={feedback} />
          </div>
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
 * One training, a result, then the people (search, boxes). With `date`: on
 * the page of a date, where people are registered; another result only once
 * the day has come. Without: « Saisie de groupe ».
 */
export function GroupEntryForm({
  trainings,
  people,
  sessionId,
  fixedTraining,
  date,
  limitReached = false,
}: {
  trainings: TrainingOption[];
  people: EntryPerson[];
  /** The server cut the list of people. */
  limitReached?: boolean;
  sessionId?: string;
  fixedTraining?: TrainingOption;
  /** First and last day of the date, and Paris day (`AAAA-MM-JJ`). */
  date?: { start: string; last: string; today: string; dayCame: boolean };
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Null: the day proposed, which follows the page. */
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const [fields, setFields] = useState({
    referenceId: fixedTraining?.id ?? trainings[0]?.id ?? "",
    result: date ? "REGISTERED" : "PASSED",
  });
  const obtained = typedDate ?? (date ? obtentionDay(date.last, date.today) : "");
  const registering = date !== undefined && fields.result === "REGISTERED";
  const onDay = date ? ` le ${formatDate(date.start)}` : "";
  const entry = useGroupEntry(
    recordGroupAction,
    registering
      ? (n) => `${peopleText(n)} inscrite${n > 1 ? "s" : ""}${onDay}.`
      : date &&
          ((n) => `${resultsText(n)} enregistré${n > 1 ? "s" : ""}, date du${onDay.slice(3)}.`),
  );
  const [wrong, setWrong] = useState<Record<string, string[]>>({});
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = entry.message ?? note;
  const form = useMessageFocus(message, !entry.pending);
  const { reload, reloading } = useReload(() => {
    entry.reset();
    setNote({
      tone: "ok",
      text: date
        ? `La date est maintenant le ${formatDate(date.start)}. Vérifie avant d'enregistrer.`
        : "La page est à jour. Vérifie avant d'enregistrer.",
    });
  });
  // On a date, the server takes its day: only an obtention may have another one.
  const showDate = !date || fields.result === "PASSED";
  // Somebody else may have registered them meanwhile: only the people offered count.
  const chosen = people.filter((p) => selected.has(p.id)).map((p) => p.id);
  const input = () => ({
    referenceId: fields.referenceId,
    date: showDate ? obtained : "",
    result: fields.result,
    personIds: chosen,
    sessionId: sessionId ?? null,
    seenDate: sessionId && date ? date.start : null,
  });
  const edited = () => {
    setWrong({});
    setNote(null);
    entry.reset();
  };
  const change = (patch: Partial<typeof fields>) => {
    setFields((f) => ({ ...f, ...patch }));
    edited();
  };
  const errorOf = (key: string) => wrong[key]?.[0] ?? entry.errorOf(key);
  const save = () => {
    if (entry.pending) return;
    const refused = refusal({
      date: date && showDate ? obtentionError(obtained, date.today) : null,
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
      className={cn("flex flex-col gap-5", aboveBar)}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {(!date || date.dayCame) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {!fixedTraining && (
            <Field label="Formation" htmlFor="ge-ref" error={errorOf("referenceId")} required>
              <Select
                id="ge-ref"
                value={fields.referenceId}
                onChange={(e) => {
                  change({ referenceId: e.target.value });
                }}
              >
                {trainings.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {showDate && (
            <Field
              label={date ? "Date d'obtention" : "Date"}
              htmlFor="ge-date"
              hint={date ? undefined : "Date de réussite, ou de la formation"}
              error={errorOf("date")}
              required={date !== undefined}
            >
              <Input
                id="ge-date"
                type="date"
                max={date?.today}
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
              value={fields.result}
              onChange={(e) => {
                change({ result: e.target.value });
              }}
            >
              {(date
                ? (["REGISTERED", "PASSED", "FAILED", "ABSENT", "TO_CONFIRM"] as const)
                : (["PASSED", "REGISTERED", "FAILED", "ABSENT", "TO_CONFIRM"] as const)
              ).map((r) => (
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
          <Button
            className="w-full"
            loading={entry.pending}
            leftIcon={<Save aria-hidden="true" />}
            onClick={save}
          >
            {!registering
              ? "Vérifier et enregistrer"
              : chosen.length === 0
                ? "Inscrire"
                : `Inscrire ${peopleText(chosen.length)}${onDay}`}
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
  const form = useMessageFocus(message, !pending);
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
      className={cn("flex flex-col gap-4", aboveBar)}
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

/** « Inscrire à une session » from a waiting list. */
export function ScheduleWish({
  wishId,
  name,
  sessions,
}: {
  wishId: string;
  name: string;
  sessions: { id: string; label: string }[];
}) {
  const { pending, feedback, run } = useFormAction<{ id: string }>();
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? "");
  if (sessions.length === 0)
    return <span className="text-small text-muted">Aucune session à venir</span>;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={`Session pour ${name}`} htmlFor={`sw-${wishId}`} className="min-w-48">
        <Select
          id={`sw-${wishId}`}
          value={sessionId}
          onChange={(e) => {
            setSessionId(e.target.value);
          }}
        >
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      </Field>
      <Button
        variant="outline"
        loading={pending}
        onClick={() => {
          run(() => scheduleWishAction({ wishId, sessionId }), { success: "Inscription faite." });
        }}
      >
        Inscrire
      </Button>
      <FormMessage feedback={feedback} />
    </div>
  );
}
