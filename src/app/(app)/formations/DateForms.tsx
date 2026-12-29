"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarPlus, CalendarX, FolderOpen, Pencil } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { formatDate } from "@/lib/dates";
import {
  addTrainingDateAction,
  cancelTrainingDateAction,
  editTrainingDateAction,
  recordGroupAction,
} from "./actions";
import { registeredText } from "./dateText";
import {
  DialogBar,
  type EntryPerson,
  guarded,
  ignoreEnter,
  PeopleChoice,
  peopleError,
  peopleText,
  refusal,
  useMessageFocus,
} from "./formTools";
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
}: {
  trainings: TrainingOption[];
  people: EntryPerson[];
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
  onDone,
}: {
  trainings: TrainingOption[];
  people: EntryPerson[];
  onDone: () => void;
}) {
  const adding = useFormAction<{ id: string; existed: boolean }>();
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
  const form = useMessageFocus(feedback, !busy);
  const training = trainings.find((t) => t.id === referenceId);

  const register = (sessionId: string) => {
    entry.submit(
      { referenceId, sessionId, date: "", result: "REGISTERED", personIds: [...selected] },
      onDone,
    );
  };
  const save = () => {
    if (busy) return;
    if (added) {
      const wrong = peopleError(selected.size);
      setWrongPeople(wrong);
      if (wrong) entry.refuse("Rien n'est enregistré.");
      else register(added.id);
      return;
    }
    adding.run(
      () =>
        guarded(async () => {
          const refused = refusal({
            referenceId: referenceId ? null : "Choisis une formation.",
            startDate: values.startDate ? null : "Indique la date.",
            personIds: selected.size > 0 ? peopleError(selected.size) : null,
          });
          return refused ?? (await addTrainingDateAction({ referenceId, ...values }));
        }),
      {
        onSuccess: (date) => {
          if (!date.existed && selected.size === 0) {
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
  const count = selected.size;
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4 [&_:is(input,select)]:scroll-mb-28"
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
            }}
            errorOf={adding.errorOf}
          />
        </>
      )}
      <PeopleChoice
        legend={added ? "Personnes à inscrire" : "Personnes à inscrire, facultatif"}
        people={people}
        selected={selected}
        onChange={(next) => {
          setSelected(next);
          setWrongPeople(null);
          entry.reset();
        }}
        error={added ? (wrongPeople ?? entry.errorOf("personIds")) : adding.errorOf("personIds")}
      />
      {entry.warnings && (
        <WarningsBox warnings={entry.warnings.list} pending={busy} onAccept={save} />
      )}
      <div data-message="">
        <FormMessage feedback={feedback} />
      </div>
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

function EditDateForm({
  date: { id, ...initial },
  dayLocked,
  onDone,
}: {
  date: DateValues & { id: string };
  dayLocked: boolean;
  onDone: () => void;
}) {
  const { pending, feedback, errorOf, run } = useFormAction<null>();
  const [values, setValues] = useState<DateValues>(initial);
  const form = useMessageFocus(feedback, !pending);
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4 [&_input]:scroll-mb-28"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <DateFields
        values={values}
        onChange={(patch) => {
          setValues((v) => ({ ...v, ...patch }));
        }}
        errorOf={errorOf}
        dayLocked={dayLocked}
        dayHint={
          dayLocked
            ? "Un résultat est déjà saisi ou à confirmer. Le jour ne peut plus changer."
            : "Les inscrits suivent la nouvelle date."
        }
      />
      <div data-message="">
        <FormMessage feedback={feedback} />
      </div>
      <DialogBar>
        <CloseButton />
        <Button
          loading={pending}
          onClick={() => {
            run(
              () =>
                guarded(
                  async () =>
                    refusal({ startDate: values.startDate ? null : "Indique la date." }) ??
                    (await editTrainingDateAction({ id, ...values })),
                ),
              { onSuccess: onDone },
            );
          }}
        >
          Enregistrer
        </Button>
      </DialogBar>
    </form>
  );
}

/** Where the registered people go, without promising what the server will not do. */
function whereTheyGo(count: number, comesBack: boolean): string {
  if (count === 0) return "Personne n'est inscrit à cette date.";
  if (!comesBack)
    return `Cette date a 12 mois ou plus et ${registeredText(count)} : seulement les personnes qui ont une demande ou une formation expirée reviennent dans À inscrire.`;
  return count === 1
    ? "La personne inscrite revient dans À inscrire."
    : `Les ${count} inscrits reviennent dans À inscrire.`;
}

/**
 * « Cette date est annulée ». With `cancelled`: a date cancelled by the old
 * version, whose registrations are still there; the same action treats them.
 */
export function CancelDateDialog({
  sessionId,
  label,
  count,
  comesBack = true,
  cancelled,
}: {
  sessionId: string;
  /** « PSE du 12/01/2027 ». */
  label: string;
  count: number;
  /** False: too old to send people back (`comesBack` of `dateText`). */
  comesBack?: boolean;
  cancelled?: { reason: string | null };
}) {
  const [open, setOpen] = useState(false);
  const title = !cancelled
    ? "Cette date est annulée"
    : comesBack
      ? "Remettre les inscrits dans À inscrire"
      : "Retirer les inscrits de cette date";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" leftIcon={<CalendarX aria-hidden="true" />}>
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent title={title} description={label}>
        <CancelDateForm
          sessionId={sessionId}
          text={whereTheyGo(count, comesBack)}
          confirm={cancelled ? title : "Annuler cette date"}
          knownReason={cancelled?.reason ?? null}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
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
  onDone: () => void;
}) {
  const { pending, feedback, errorOf, run } = useFormAction<{ people: number }>();
  const [typed, setTyped] = useState("");
  const form = useMessageFocus(feedback, !pending);
  const known = knownReason !== null && knownReason.trim().length >= 3;
  const reason = known ? knownReason : typed;
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4"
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
            }}
          />
        </Field>
      )}
      <div data-message="">
        <FormMessage feedback={feedback} />
      </div>
      <DialogBar>
        <CloseButton />
        <Button
          loading={pending}
          onClick={() => {
            run(
              () =>
                guarded(
                  async () =>
                    refusal({
                      reason: reason.trim().length >= 3 ? null : "Le motif est obligatoire.",
                    }) ?? (await cancelTrainingDateAction({ id: sessionId, reason })),
                ),
              { onSuccess: onDone },
            );
          }}
        >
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
          run(
            () =>
              guarded(() =>
                addTrainingDateAction({ referenceId, startDate: day, place: place ?? "" }),
              ),
            {
              onSuccess: ({ id }) => {
                router.push(`/formations/sessions/${id}`);
              },
            },
          );
        }}
      >
        Ouvrir cette date
      </Button>
      <FormMessage feedback={feedback} />
    </div>
  );
}
