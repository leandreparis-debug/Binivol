"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, fieldErrorClasses, Input } from "@/components/ui/Field";
import { MissionOrganizer, MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { MISSION_ORGANIZER_LABELS, MISSION_TYPE_LABELS } from "@/lib/labels";
import {
  MISSION_NAME_MAX,
  MISSION_PLACE_MAX,
  missionDaySchema,
  ORGANIZER_OTHER_MAX,
} from "@/lib/missions";
import { isoDay } from "@/lib/todos";
import type { MissionCandidate, MissionRow } from "@/server/services/missions";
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
  const { pending, feedback, errorOf, run } = useFormAction<{ id: string } | null>();
  // Stays true until the mission opens: a second click would create it twice.
  const [saved, setSaved] = useState(false);
  const busy = pending || saved;
  const formRef = useRefusalFocus(feedback, !busy);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(initialPersonIds));
  const [fields, setFields] = useState({
    type: mission?.type ?? MissionType.POSTE,
    name: mission?.name ?? "",
    date: mission ? isoDay(mission.date) : today,
    organizer: mission?.organizer ?? null,
    organizerOther: mission?.organizerOther ?? "",
    place: mission?.place ?? "",
  });
  const initialHours: TypedHours = {
    start: mission?.startTime ?? "",
    end: mission?.endTime ?? "",
  };
  const [hours, setHours] = useState(initialHours);
  const hoursChanged = hours.start !== initialHours.start || hours.end !== initialHours.end;
  // An old mission keeps its length as long as its hours are not given.
  const oldLength = mission?.endTime === null ? mission.durationMinutes : null;
  const keepsLength = oldLength !== null && !hoursChanged;
  const organizerRequired = mission?.organizer !== null;
  const organizerError = errorOf("organizer");
  const change = (patch: Partial<typeof fields>) => {
    setFields((f) => ({ ...f, ...patch }));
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
            mission
              ? updateMissionAction({ missionId: mission.id, ...input })
              : createMissionAction({ ...input, personIds: [...selected] }),
          {
            // Nothing to compare with yet: a second try could create it twice.
            ...(!mission && {
              lost: "Connexion perdue. Regarde la liste des missions avant de recommencer.",
            }),
            onSuccess: (data) => {
              setSaved(true);
              const id = data?.id ?? mission?.id;
              // `replace`: « back » must not show the form again.
              if (id) router.replace(`/benevoles/missions/${id}`);
            },
          },
        );
      }}
    >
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
