"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarPlus, CalendarX, FolderOpen, Pencil } from "lucide-react";
import { type FormFeedback, FormMessage, useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import {
  addTrainingDateAction,
  cancelTrainingDateAction,
  editTrainingDateAction,
  recordGroupAction,
} from "./actions";
import {
  chosenIds,
  type EntryPerson,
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
import { type TrainingOption, useGroupEntry, WarningsBox } from "./TrainingForms";

/** What is known of a date; days as `AAAA-MM-JJ`, « » when empty. */
interface DateValues {
  startDate: string;
  endDate: string;
  place: string;
  pegassUrl: string;
}
type SetValues = (patch: Partial<DateValues>) => void;

/** Day, end, place and Pegass link, shared by « Ajouter » and « Modifier ». */
function DateFields({
  values,
  onChange,
  errorOf,
  dayHint,
  dayLocked = false,
}: {
  values: DateValues;
  onChange: SetValues;
  errorOf: (key: string) => string | undefined;
  dayHint?: string | undefined;
  dayLocked?: boolean;
}) {
  const props = (key: keyof DateValues) => ({
    value: values[key],
    onKeyDown: ignoreEnter,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      onChange({ [key]: e.target.value });
    },
  });
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" hint={dayHint} error={errorOf("startDate")} required>
          <Input type="date" disabled={dayLocked} {...props("startDate")} />
        </Field>
        <Field label="Fin (facultatif)" error={errorOf("endDate")}>
          <Input type="date" min={values.startDate || undefined} {...props("endDate")} />
        </Field>
      </div>
      <Field label="Lieu (facultatif)" error={errorOf("place")}>
        <Input maxLength={120} autoComplete="off" {...props("place")} />
      </Field>
      <Field label="Lien Pegass (facultatif)" error={errorOf("pegassUrl")}>
        <Input type="url" inputMode="url" autoComplete="off" {...props("pegassUrl")} />
      </Field>
    </>
  );
}

function CloseButton() {
  return (
    <DialogClose asChild>
      <Button variant="ghost">Fermer</Button>
    </DialogClose>
  );
}

/** « Ajouter une date », and register people on it at once if some are chosen. */
export function AddDateDialog({
  trainings,
  people,
  limitReached = false,
}: {
  trainings: TrainingOption[];
  people: EntryPerson[];
  /** The server cut the list of people. */
  limitReached?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="self-start" leftIcon={<CalendarPlus aria-hidden="true" />}>
          Ajouter une date
        </Button>
      </DialogTrigger>
      <DialogContent title="Ajouter une date">
        <AddDateForm
          trainings={trainings}
          people={people}
          limitReached={limitReached}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Two steps on the server: the date, then the registrations, which may show
 * warnings or be refused. Once the date is there, its fields are closed, so
 * that a second try never adds another one.
 */
function AddDateForm({
  trainings,
  people,
  limitReached,
  onDone,
}: {
  trainings: TrainingOption[];
  people: EntryPerson[];
  limitReached: boolean;
  onDone: () => void;
}) {
  const adding = useFieldsAction<{ id: string; existed: boolean }>();
  const entry = useGroupEntry(recordGroupAction);
  const [referenceId, setReferenceId] = useState("");
  const [values, setValues] = useState<DateValues>({
    startDate: "",
    endDate: "",
    place: "",
    pegassUrl: "",
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [added, setAdded] = useState<{ id: string; existed: boolean } | null>(null);
  const [wrongPeople, setWrongPeople] = useState<string | null>(null);
  const busy = adding.pending || entry.pending;
  const feedback = added ? entry.message : adding.feedback;
  const form = useRefusalFocus(feedback, !busy);
  const training = trainings.find((t) => t.id === referenceId);

  const register = (sessionId: string) => {
    entry.submit(
      {
        referenceId,
        sessionId,
        seenDate: values.startDate,
        date: "",
        result: "REGISTERED",
        personIds: chosen,
      },
      onDone,
    );
  };
  // The date found or added is no longer the one shown: its fields open again.
  const { reload, reloading } = useReload(() => {
    setAdded(null);
    entry.reset();
    adding.reset();
  });
  // Somebody who left the list since is not sent.
  const chosen = chosenIds(people, selected, training?.pse === true);
  const count = chosen.length;
  const save = () => {
    if (busy) return;
    if (added) {
      const wrong = peopleError(count);
      setWrongPeople(wrong);
      if (wrong) entry.refuse("Personne n'est inscrit.");
      else register(added.id);
      return;
    }
    adding.run(
      async () => {
        const refused = refusal({
          referenceId: referenceId ? null : "Choisis une formation.",
          startDate: values.startDate ? null : "Indique la date.",
          personIds: count > 0 ? peopleError(count) : null,
        });
        return refused ?? (await addTrainingDateAction({ referenceId, ...values }));
      },
      {
        onSuccess: (date) => {
          if (!date.existed && count === 0) {
            onDone();
            return;
          }
          setAdded(date);
          // An existing day keeps its own details: the user sees it before registering.
          if (!date.existed) register(date.id);
        },
      },
    );
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      // Enter in a field never adds a date nor registers a whole list.
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {added ? (
        <div role="status" className="flex flex-col gap-1 rounded-inner bg-band px-4 py-3">
          <p className="font-semibold text-ink">
            {training?.code}, {formatDate(values.startDate)}
          </p>
          <p className="text-small text-ink">
            {added.existed
              ? "Cette date existait déjà. Tu peux y inscrire des personnes. Son lieu et ses autres détails n'ont pas changé."
              : "La date est ajoutée. Il reste à inscrire les personnes choisies."}
          </p>
        </div>
      ) : (
        <>
          <Field label="Formation" error={adding.errorOf("referenceId")} required>
            <Select
              value={referenceId}
              onChange={(e) => {
                setReferenceId(e.target.value);
                adding.corrected("referenceId");
              }}
            >
              <option value="">Choisir</option>
              {trainings.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} — {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <DateFields
            values={values}
            onChange={(patch) => {
              setValues((v) => ({ ...v, ...patch }));
              adding.corrected(...Object.keys(patch));
            }}
            errorOf={adding.errorOf}
          />
        </>
      )}
      <PeopleChoice
        legend={added ? "Personnes à inscrire" : "Personnes à inscrire, facultatif"}
        people={people}
        limitReached={limitReached}
        pse={training?.pse === true}
        selected={new Set(chosen)}
        onChange={(next) => {
          setSelected(next);
          adding.corrected("personIds");
          setWrongPeople(null);
          entry.reset();
        }}
        error={added ? (wrongPeople ?? entry.errorOf("personIds")) : adding.errorOf("personIds")}
      />
      {entry.warnings && (
        <WarningsBox warnings={entry.warnings.list} pending={busy} onAccept={save} />
      )}
      <Message feedback={feedback} reload={reload} reloading={reloading} />
      <DialogBar>
        <CloseButton />
        {!entry.warnings && (
          <Button loading={busy} onClick={save}>
            {added
              ? count > 0
                ? `Inscrire ${peopleText(count)}`
                : "Inscrire"
              : count > 0
                ? `Ajouter la date et inscrire ${peopleText(count)}`
                : "Ajouter la date"}
          </Button>
        )}
      </DialogBar>
    </form>
  );
}

/** « Modifier la date »: the registered people follow the new day. */
export function EditDateDialog({
  date,
  dayLocked = false,
}: {
  date: DateValues & { id: string };
  /** A result is entered: the day cannot change any more. */
  dayLocked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="soft" leftIcon={<Pencil aria-hidden="true" />}>
          Modifier la date
        </Button>
      </DialogTrigger>
      <DialogContent title="Modifier la date">
        <EditDateForm
          date={date}
          dayLocked={dayLocked}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

const FIELD_NAMES: readonly [keyof DateValues, string][] = [
  ["startDate", "date"],
  ["endDate", "fin"],
  ["place", "lieu"],
  ["pegassUrl", "lien Pegass"],
];

/** « Changé entre-temps : lieu (Viroflay). », with the values now recorded. */
function changesText(before: DateValues, now: DateValues): string {
  const changes = FIELD_NAMES.filter(([key]) => before[key] !== now[key]).map(([key, name]) => {
    const value = key === "startDate" || key === "endDate" ? formatDate(now[key]) : now[key];
    return `${name} (${now[key] ? value : "vide"})`;
  });
  return changes.length === 0
    ? "La page est à jour. Vérifie avant d'enregistrer."
    : `Changé entre-temps : ${changes.join(", ")}. Vérifie avant d'enregistrer.`;
}

function EditDateForm({
  date,
  dayLocked,
  onDone,
}: {
  date: DateValues & { id: string };
  dayLocked: boolean;
  onDone: () => void;
}) {
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  /** The date as the form showed it: the server refuses if it changed since. */
  const [seen, setSeen] = useState(date);
  const [typed, setTyped] = useState<Partial<DateValues>>({});
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = feedback ?? note;
  const form = useRefusalFocus(message, !pending);
  // What is typed is kept, the rest takes the values now recorded.
  const { reload, reloading } = useReload(() => {
    reset();
    const lost = dayLocked && typed.startDate !== undefined && typed.startDate !== date.startDate;
    const dropped = lost
      ? `Le jour ne peut plus changer : le ${formatDate(typed.startDate)} n'est pas gardé. `
      : "";
    setNote({ tone: "ok", text: dropped + changesText(seen, date) });
    setSeen(date);
  });
  const { id, ...known } = seen;
  // Once a result is entered, a day typed before can never be saved.
  const values = { ...known, ...typed, ...(dayLocked && { startDate: known.startDate }) };
  const save = () => {
    setNote(null);
    run(
      async () =>
        refusal({ startDate: values.startDate ? null : "Indique la date." }) ??
        (await editTrainingDateAction({
          id,
          ...values,
          seen: {
            startDate: known.startDate,
            endDate: known.endDate || null,
            place: known.place || null,
            pegassUrl: known.pegassUrl || null,
          },
        })),
      { onSuccess: onDone },
    );
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <DateFields
        values={values}
        onChange={(patch) => {
          setTyped((v) => ({ ...v, ...patch }));
          corrected(...Object.keys(patch));
        }}
        errorOf={errorOf}
        dayLocked={dayLocked}
        dayHint={
          dayLocked
            ? "Un résultat est déjà saisi ou à confirmer. Le jour ne peut plus changer."
            : "Les inscrits suivent la nouvelle date."
        }
      />
      <Message feedback={message} reload={reload} reloading={reloading} />
      <DialogBar>
        <CloseButton />
        <Button loading={pending} onClick={save}>
          Enregistrer
        </Button>
      </DialogBar>
    </form>
  );
}

/** Somebody registered on a date; `comesBack` once it is cancelled, says the server. */
interface Registered {
  name: string;
  comesBack: boolean;
}

/** Where the registered people go, without promising what will not happen. */
function whereTheyGo(people: readonly Registered[]): string {
  const total = people.length;
  const lost = people.filter((p) => !p.comesBack).map((p) => p.name);
  const back = total - lost.length;
  if (total === 0) return "Personne n'est inscrit à cette date.";
  if (total === 1)
    return lost.length === 0
      ? "La personne inscrite revient dans À inscrire."
      : `La personne inscrite ne revient pas dans À inscrire : ${lost.join("")}.`;
  if (lost.length === 0) return `Les ${total} inscrits reviennent dans À inscrire.`;
  const who =
    back === 0
      ? `Aucun des ${total} inscrits ne revient`
      : back === 1
        ? `1 inscrit sur ${total} revient`
        : `${back} inscrits sur ${total} reviennent`;
  return `${who} dans À inscrire. Pas dans la liste ensuite : ${lost.join(", ")}.`;
}

/**
 * « Annuler cette date ». With `cancelled`: a date cancelled by the old
 * version, whose registrations are still there; the same action treats them.
 */
export function CancelDateDialog({
  sessionId,
  label,
  people,
  cancelled,
  beside = false,
}: {
  sessionId: string;
  /** « PSE du 12/01/2027 ». */
  label: string;
  /** The registered people. */
  people: Registered[];
  cancelled?: { reason: string | null };
  /** Beside the list of dates: a plain link at the end, and what was done is said there. */
  beside?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { trigger, markSaved, onCloseAutoFocus } = useFocusAfter();
  const board = useBoard();
  const title = !cancelled
    ? "Annuler cette date"
    : people.every((p) => p.comesBack)
      ? "Remettre les inscrits dans À inscrire"
      : "Retirer les inscrits de cette date";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {beside && !cancelled ? (
          <Button ref={trigger} variant="ghost" className="underline underline-offset-4">
            Cette date est annulée
          </Button>
        ) : (
          <Button ref={trigger} variant="outline" leftIcon={<CalendarX aria-hidden="true" />}>
            {title}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={title} description={label} onCloseAutoFocus={onCloseAutoFocus}>
        <CancelDateForm
          sessionId={sessionId}
          text={whereTheyGo(people)}
          confirm={title}
          knownReason={cancelled?.reason ?? null}
          onDone={({ pseToCheck }) => {
            const done = cancelled ? "Les inscriptions sont retirées." : "La date est annulée.";
            if (pseToCheck > 0) board.announce(`${done} ${pseText(pseToCheck)}`);
            else if (beside) board.announce(done);
            markSaved();
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** A module they no longer have, though registered for the PSE: nothing else changes. */
const pseText = (n: number) =>
  n === 1
    ? "1 personne est inscrite au PSE : vérifie son parcours."
    : `${n} personnes sont inscrites au PSE : vérifie leur parcours.`;

interface Cancelled {
  people: number;
  pseToCheck: number;
}

function CancelDateForm({
  sessionId,
  text,
  confirm,
  knownReason,
  onDone,
}: {
  sessionId: string;
  text: string;
  confirm: string;
  /** The date was cancelled with it: it is kept, not asked again. */
  knownReason: string | null;
  onDone: (cancelled: Cancelled) => void;
}) {
  const { pending, feedback, errorOf, corrected, run } = useFieldsAction<Cancelled>();
  const [typed, setTyped] = useState("");
  const form = useRefusalFocus(feedback, !pending);
  const known = knownReason !== null && knownReason.trim().length >= 3;
  const reason = known ? knownReason : typed;
  const save = () => {
    run(
      async () =>
        refusal({ reason: reason.trim().length >= 3 ? null : "Le motif est obligatoire." }) ??
        (await cancelTrainingDateAction({ id: sessionId, reason })),
      { onSuccess: onDone },
    );
  };
  return (
    <form
      ref={form}
      noValidate
      className={cn("flex flex-col gap-4", aboveDialogBar)}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <p className="text-body text-ink">{text}</p>
      {!known && (
        <Field label="Motif" error={errorOf("reason")} required>
          <Textarea
            rows={3}
            maxLength={500}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              corrected("reason");
            }}
          />
        </Field>
      )}
      <FormMessage feedback={feedback} />
      <DialogBar>
        <CloseButton />
        <Button loading={pending} onClick={save}>
          {confirm}
        </Button>
      </DialogBar>
    </form>
  );
}

/** « Ouvrir cette date »: an imported day gets its page, with its people. */
export function OpenDateButton({
  referenceId,
  day,
  place,
  label,
}: {
  referenceId: string;
  /** `AAAA-MM-JJ`. */
  day: string;
  place: string | null;
  label: string;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useFormAction<{ id: string; existed: boolean }>();
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="soft"
        size="sm"
        aria-label={`Ouvrir cette date, ${label}`}
        loading={pending}
        leftIcon={<FolderOpen className="size-4" aria-hidden="true" />}
        onClick={() => {
          run(() => addTrainingDateAction({ referenceId, startDate: day, place: place ?? "" }), {
            onSuccess: ({ id }) => {
              router.push(`/formations/sessions/${id}`);
            },
          });
        }}
      >
        Ouvrir cette date
      </Button>
      <FormMessage feedback={feedback} />
    </div>
  );
}
