"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, fieldErrorClasses, Input } from "@/components/ui/Field";
import { MissionOrganizer, MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { MISSION_ORGANIZER_LABELS, MISSION_TYPE_LABELS } from "@/lib/labels";
import {
  formatDuration,
  formatHours,
  MISSION_NAME_MAX,
  MISSION_PLACE_MAX,
  missionDaySchema,
  organizerText,
  ORGANIZER_OTHER_MAX,
} from "@/lib/missions";
import { formatDayWithWeekday } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import type {
  MissionCandidate,
  MissionFields,
  MissionOutcome,
  MissionRow,
} from "@/server/services/missions";
import { createMissionAction, updateMissionAction } from "./actions";
import { Choices } from "./Choices";
import { HoursFields, oldLengthNote, type TypedHours } from "./HoursFields";
import { PeopleField } from "./PeoplePicker";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";

const ORGANIZERS = Object.values(MissionOrganizer).map(
  (o) => [o, MISSION_ORGANIZER_LABELS[o]] as const,
);
const NO_NAME_HINT = "Ne mets pas de nom de personne ici.";

/** A mission as the page knows it. */
type Known = MissionFields & { durationMinutes: number };

const fieldsOf = (m: Known) => ({
  type: m.type,
  name: m.name,
  date: isoDay(m.date),
  organizer: m.organizer,
  organizerOther: m.organizerOther ?? "",
  place: m.place ?? "",
});
/** Sent with a change, for the server to compare. */
const sentBack = (m: Known): MissionFields => ({
  type: m.type,
  name: m.name,
  date: m.date,
  startTime: m.startTime,
  endTime: m.endTime,
  organizer: m.organizer,
  organizerOther: m.organizerOther,
  place: m.place,
});
type Fields = ReturnType<typeof fieldsOf>;
const hoursOf = (m: Known): TypedHours => ({ start: m.startTime ?? "", end: m.endTime ?? "" });
const sameHours = (a: TypedHours, b: TypedHours) => a.start === b.start && a.end === b.end;

/** What the user has not touched takes the new value, what she typed stays. */
function mergeFields(typed: Fields, before: Fields, now: Fields): Fields {
  const pick = <K extends keyof Fields>(key: K) =>
    typed[key] === before[key] ? now[key] : typed[key];
  // « Pour » and its text go together.
  const organizer =
    typed.organizer === before.organizer && typed.organizerOther === before.organizerOther
      ? now
      : typed;
  return {
    type: pick("type"),
    name: pick("name"),
    date: pick("date"),
    place: pick("place"),
    organizer: organizer.organizer,
    organizerOther: organizer.organizerOther,
  };
}

/** What somebody else wrote, field by field: « Nom : Réseau du parc ». */
function differences(before: Known, now: Known): string[] {
  const texts = (m: Known) => ({
    Type: MISSION_TYPE_LABELS[m.type],
    Nom: m.name,
    Date: formatDayWithWeekday(m.date),
    Heures:
      m.startTime && m.endTime
        ? formatHours(m.startTime, m.endTime)
        : [m.startTime, formatDuration(m.durationMinutes)].filter(Boolean).join(", "),
    Pour: organizerText(m) ?? "aucun choix",
    Lieu: m.place ?? "aucun",
  });
  const old = texts(before);
  return Object.entries(texts(now)).flatMap(([label, text]) =>
    text === old[label as keyof typeof old] ? [] : [`${label} : ${text}`],
  );
}

/** Creates a mission (with `people` to choose from), or changes `mission`. Then opens it. */
export function MissionForm({
  mission,
  ownHours = 0,
  people,
  initialPersonIds,
  today,
}: {
  mission?: MissionRow;
  /** People of the mission with their own hours: new hours do not change theirs. */
  ownHours?: number;
  people?: MissionCandidate[];
  /** People chosen at the start, among `people`. */
  initialPersonIds?: readonly string[];
  /** Paris day, `AAAA-MM-JJ`: the date a new mission starts with. */
  today: string;
}) {
  const router = useRouter();
  const { pending, feedback, errorOf, run } = useFormAction<{ id: string } | MissionOutcome>();
  // Stays true until the mission opens: a second click would create it twice.
  const [saved, setSaved] = useState(false);
  const busy = pending || saved;
  const formRef = useRefusalFocus(feedback, !busy);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(initialPersonIds));
  /** The mission these fields replace: the one of the page, then the one she was told of. */
  const [seen, setSeen] = useState<Known | null>(mission ?? null);
  /** What somebody else changed while this form was open. */
  const [other, setOther] = useState<{ by: string | null; changes: string[] } | null>(null);
  const otherRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (other) otherRef.current?.focus();
  }, [other]);
  const [fields, setFields] = useState<Fields>(
    mission
      ? fieldsOf(mission)
      : {
          type: MissionType.POSTE,
          name: "",
          date: today,
          organizer: null,
          organizerOther: "",
          place: "",
        },
  );
  const initialHours: TypedHours = seen ? hoursOf(seen) : { start: "", end: "" };
  const [hours, setHours] = useState(initialHours);
  const hoursChanged = !sameHours(hours, initialHours);
  // An old mission keeps its length as long as its hours are not given.
  const oldLength = seen?.endTime === null ? seen.durationMinutes : null;
  const keepsLength = oldLength !== null && !hoursChanged;
  const organizerRequired = seen?.organizer !== null;
  const organizerError = errorOf("organizer");
  const change = (patch: Partial<typeof fields>) => {
    setFields((f) => ({ ...f, ...patch }));
  };
  /** Changed meanwhile: nothing was saved, the form takes what the user had not touched. */
  const takeOther = (now: Known, by: string | null) => {
    if (!seen) return;
    setFields((typed) => mergeFields(typed, fieldsOf(seen), fieldsOf(now)));
    if (!hoursChanged) setHours(hoursOf(now));
    setOther({ by, changes: differences(seen, now) });
    setSeen(now);
  };
  // Null while a year is being typed (0002, 0020…): the people are left alone.
  const date = useMemo(() => missionDaySchema.safeParse(fields.date).data ?? null, [fields.date]);

  return (
    <form
      ref={formRef}
      noValidate
      className={cn("flex flex-col gap-6", aboveStickyBar(feedback !== null))}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const input = {
          ...fields,
          startTime: keepsLength ? "" : hours.start,
          endTime: keepsLength ? "" : hours.end,
        };
        run(
          () =>
            mission && seen
              ? updateMissionAction({ missionId: mission.id, ...input, seen: sentBack(seen) })
              : createMissionAction({ ...input, personIds: [...selected] }),
          {
            // Nothing to compare with yet: a second try could create it twice.
            ...(!mission && {
              lost: "Connexion perdue. Regarde la liste des missions avant de recommencer.",
            }),
            onSuccess: (data) => {
              if ("status" in data && data.status === "changed") {
                takeOther(data.mission, data.by);
                return;
              }
              setSaved(true);
              const id = "id" in data ? data.id : mission?.id;
              // `replace`: « back » must not show the form again.
              if (id) router.replace(`/benevoles/missions/${id}`);
            },
          },
        );
      }}
    >
      {other && (
        <div
          ref={otherRef}
          role="alert"
          tabIndex={-1}
          className="flex flex-col gap-1 rounded-inner bg-warn-soft p-4 text-small text-ink focus-ring"
        >
          <p className="font-semibold">
            {other.by
              ? `${other.by} a changé cette mission pendant ce temps.`
              : "Cette mission a changé pendant ce temps."}
          </p>
          <ul className="list-disc pl-5 wrap-anywhere">
            {other.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
          <p>
            Rien n&apos;est encore enregistré. Ce que tu as tapé est resté, le reste est à jour.
            Vérifie, puis enregistre.
          </p>
        </div>
      )}
      <div className="flex flex-col gap-4">
        <div role="group" aria-label="Type de mission" className="flex flex-wrap gap-1.5 sm:gap-2">
          {Object.values(MissionType).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={fields.type === type}
              // The four types hold on one line of a phone.
              className={cn(filterClasses(fields.type === type), "max-sm:px-3")}
              onClick={() => {
                change({ type });
              }}
            >
              <SteadyLabel>{MISSION_TYPE_LABELS[type]}</SteadyLabel>
            </button>
          ))}
        </div>
        <Field
          label={fields.type === "AUTRE" ? "Quelle mission ?" : "Nom"}
          hint={NO_NAME_HINT}
          error={errorOf("name")}
          required
        >
          <Input
            value={fields.name}
            maxLength={MISSION_NAME_MAX}
            autoComplete="off"
            onChange={(e) => {
              change({ name: e.target.value });
            }}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date" error={errorOf("date")} required>
            <Input
              type="date"
              value={fields.date}
              onChange={(e) => {
                change({ date: e.target.value });
              }}
            />
          </Field>
          <HoursFields
            value={hours}
            onChange={setHours}
            errors={{ start: errorOf("startTime"), end: errorOf("endTime") }}
            required={oldLength === null}
            note={
              oldLength === null
                ? "Le temps d'engagement se calcule avec les deux heures."
                : oldLengthNote(oldLength)
            }
            className="sm:col-span-2"
          />
        </div>
        {hoursChanged && ownHours > 0 && (
          <p role="status" className="rounded-inner bg-warn px-4 py-2.5 text-small text-ink">
            {ownHours === 1
              ? "1 personne a ses propres heures. Elles ne changent pas : vérifie-les ensuite."
              : `${String(ownHours)} personnes ont leurs propres heures. Elles ne changent pas : vérifie-les ensuite.`}
          </p>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-small font-medium text-ink" aria-hidden="true">
            Pour{organizerRequired && " *"}
          </span>
          <Choices
            label="Pour"
            name="organizer"
            value={fields.organizer}
            options={ORGANIZERS}
            required={organizerRequired}
            errorId={organizerError && "organizer-error"}
            onChange={(organizer) => {
              change({ organizer });
            }}
          />
          {organizerError && (
            <p id="organizer-error" role="alert" className={fieldErrorClasses}>
              {organizerError}
            </p>
          )}
        </div>
        {fields.organizer === "AUTRE" && (
          <Field
            label="Précise"
            hint="Une autre UL, par exemple. Pas de nom de personne."
            error={errorOf("organizerOther")}
            required
          >
            <Input
              value={fields.organizerOther}
              maxLength={ORGANIZER_OTHER_MAX}
              autoComplete="off"
              onChange={(e) => {
                change({ organizerOther: e.target.value });
              }}
            />
          </Field>
        )}
        <Field label="Lieu (facultatif)" hint={NO_NAME_HINT} error={errorOf("place")}>
          <Input
            value={fields.place}
            maxLength={MISSION_PLACE_MAX}
            autoComplete="off"
            onChange={(e) => {
              change({ place: e.target.value });
            }}
          />
        </Field>
      </div>
      {people && (
        <PeopleField
          people={people}
          date={date}
          today={today}
          selected={selected}
          onChange={setSelected}
          error={errorOf("personIds")}
        />
      )}
      <StickyBar>
        <FormMessage feedback={feedback} />
        <Button type="submit" size="lg" loading={busy} className="w-full">
          {mission ? "Enregistrer les changements" : "Enregistrer la mission"}
        </Button>
      </StickyBar>
    </form>
  );
}
