"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, Input } from "@/components/ui/Field";
import { MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { MISSION_TYPE_LABELS } from "@/lib/labels";
import {
  formatDuration,
  MISSION_NAME_MAX,
  MISSION_PLACE_MAX,
  missionSchema,
  parseDuration,
} from "@/lib/missions";
import { isoDay } from "@/lib/todos";
import type { MissionCandidate, MissionRow } from "@/server/services/missions";
import { createMissionAction, updateMissionAction } from "./actions";
import { PeopleField } from "./PeoplePicker";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";

const NO_NAME_HINT = "Ne mets pas de nom de personne ici.";

/** Creates a mission (with `people` to choose from), or changes `mission`. Then opens it. */
export function MissionForm({
  mission,
  people,
  initialPersonIds,
  today,
}: {
  mission?: MissionRow;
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
    startTime: mission?.startTime ?? "",
    durationMinutes: mission ? formatDuration(mission.durationMinutes) : "",
    place: mission?.place ?? "",
  });
  const change = (patch: Partial<typeof fields>) => {
    setFields((f) => ({ ...f, ...patch }));
  };
  // Null while a year is being typed (0002, 0020…): the people are left alone.
  const date = useMemo(
    () => missionSchema.shape.date.safeParse(fields.date).data ?? null,
    [fields.date],
  );
  const minutes = parseDuration(fields.durationMinutes);

  return (
    <form
      ref={formRef}
      noValidate
      className={cn("flex flex-col gap-6", aboveStickyBar(feedback !== null))}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        run(
          () =>
            mission
              ? updateMissionAction({ missionId: mission.id, ...fields })
              : createMissionAction({ ...fields, personIds: [...selected] }),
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
          <Field label="Heure de début (facultatif)" error={errorOf("startTime")}>
            <Input
              type="time"
              value={fields.startTime}
              onChange={(e) => {
                change({ startTime: e.target.value });
              }}
            />
          </Field>
          <Field
            label="Durée"
            // A number alone is in hours: « 90 » typed for minutes must be seen.
            hint={minutes === null ? "Exemple : 8 h" : `Soit ${formatDuration(minutes)}`}
            error={errorOf("durationMinutes")}
            required
          >
            <Input
              value={fields.durationMinutes}
              autoComplete="off"
              onChange={(e) => {
                change({ durationMinutes: e.target.value });
              }}
            />
          </Field>
        </div>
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
