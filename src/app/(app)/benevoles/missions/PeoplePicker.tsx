"use client";

import { useEffect, useId, useState } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { fieldErrorClasses, SearchInput } from "@/components/ui/Field";
import { PERSON_STATUS_LABELS } from "@/lib/labels";
import { canJoinMission, defaultAttendanceState } from "@/lib/missions";
import type { MissionCandidate } from "@/server/services/missions";

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const nameOf = (p: MissionCandidate) => `${p.firstName} ${p.lastName}`;
/** Archived people are never among the candidates. */
const canJoin = (p: MissionCandidate, date: Date) =>
  canJoinMission({ ...p, archived: false }, date);

export interface PeoplePickerProps {
  people: readonly MissionCandidate[];
  /** Day of the mission; null while the date typed is not a valid one. */
  date: Date | null;
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
}

/**
 * Search and boxes to choose people. The choice survives a new search. Those
 * who left before the date are not offered; when the date changes, they are
 * taken out of the choice, with a message.
 */
export function PeoplePicker({ people, date, selected, onChange }: PeoplePickerProps) {
  const [query, setQuery] = useState("");
  const [dropped, setDropped] = useState<string[]>([]);

  useEffect(() => {
    if (!date) return;
    const gone = people.filter((p) => selected.has(p.id) && !canJoin(p, date));
    if (gone.length === 0) return;
    const goneIds = new Set(gone.map((p) => p.id));
    setDropped((names) => [...names, ...gone.map(nameOf)]);
    onChange(new Set([...selected].filter((id) => !goneIds.has(id))));
  }, [people, date, selected, onChange]);

  const offered = date ? people.filter((p) => canJoin(p, date)) : people;
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = offered.filter((p) => {
    const name = fold(nameOf(p));
    return words.every((word) => name.includes(word));
  });

  const seen = new Set<string>();
  const homonyms = new Set<string>();
  for (const name of offered.map(nameOf)) (seen.has(name) ? homonyms : seen).add(name);
  const hintOf = (p: MissionCandidate) =>
    [
      homonyms.has(nameOf(p)) ? p.ref : null,
      p.status === "ACTIVE" ? null : PERSON_STATUS_LABELS[p.status],
    ]
      .filter(Boolean)
      .join(", ") || undefined;

  const droppedText =
    dropped.length === 0
      ? null
      : dropped.length === 1
        ? `1 personne enlevée de ton choix, car partie avant cette date : ${dropped.join("")}.`
        : `${dropped.length} personnes enlevées de ton choix, car parties avant cette date : ${dropped.join(", ")}.`;
  const plural = selected.size > 1 ? "s" : "";
  return (
    <div className="flex flex-col gap-3">
      <SearchInput
        aria-label="Chercher par nom"
        placeholder="Chercher par nom"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          // « Rechercher » on a phone keyboard must not save the form around.
          if (e.key === "Enter") e.preventDefault();
        }}
      />
      <p className="text-small text-ink">
        {selected.size} personne{plural} choisie{plural}
      </p>
      {/* Always there, even empty, so that a screen reader announces the message. */}
      <p role="status">
        {droppedText && (
          <span className="block rounded-inner bg-warn-soft px-3 py-2 text-small text-ink">
            {droppedText}
          </span>
        )}
      </p>
      {shown.length === 0 ? (
        <p className="text-body text-ink">
          {words.length > 0 ? "Personne à ce nom." : "Personne à ajouter."}
        </p>
      ) : (
        // Its own scroll with a mouse only: on a phone it would trap the finger.
        <ul className="relative grid gap-1 sm:grid-cols-2 lg:max-h-96 lg:overflow-y-auto">
          {shown.map((p) => (
            <li key={p.id}>
              <Checkbox
                checked={selected.has(p.id)}
                label={nameOf(p)}
                hint={hintOf(p)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(p.id);
                  else next.delete(p.id);
                  setDropped([]);
                  onChange(next);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The picker under its question, which follows the date: before today the
 * people added are present, from today they are registered.
 */
export function PeopleField({
  today,
  error,
  ...picker
}: PeoplePickerProps & {
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  error?: string;
}) {
  const errorId = useId();
  const past =
    picker.date !== null &&
    defaultAttendanceState(picker.date, new Date(`${today}T00:00:00.000Z`)) === "PRESENT";
  return (
    <fieldset className="min-w-0" aria-describedby={error ? errorId : undefined}>
      <legend className="mb-3">
        <h2 className="text-section text-ink">{past ? "Qui était là ?" : "Qui est inscrit ?"}</h2>
      </legend>
      <PeoplePicker {...picker} />
      {error && (
        <p id={errorId} role="alert" className={`mt-3 ${fieldErrorClasses}`}>
          {error}
        </p>
      )}
    </fieldset>
  );
}
