"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, UserMinus } from "lucide-react";
import { useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, Input } from "@/components/ui/Field";
import type { MissionAttendanceState, MissionRole } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import {
  MISSION_ATTENDANCE_STATE_LABELS,
  MISSION_ROLE_LABELS,
  PERSON_STATUS_LABELS,
} from "@/lib/labels";
import { formatDuration, parseDuration } from "@/lib/missions";
import type { AttendanceLine } from "@/server/services/missions";
import { ConfirmButton } from "../../../a-faire/ConfirmButton";
import { removeFromMissionAction, saveAttendanceAction } from "../actions";

/** What the responsible chose for one person, and the line as it was at that moment. */
interface Draft {
  loaded: AttendanceLine;
  state?: MissionAttendanceState;
  role?: MissionRole;
  /** Text typed. */
  hours?: string;
}

/** A line as shown: the choices over the values of the page. */
interface Row {
  line: AttendanceLine;
  loaded: AttendanceLine;
  state: MissionAttendanceState;
  role: MissionRole;
  hours: string;
  /** What is sent: the text typed, or the number loaded (« 90 » as text means 90 hours). */
  minutes: string | number | null;
}

const hoursText = (minutes: number | null) => (minutes === null ? "" : formatDuration(minutes));

function toRow(line: AttendanceLine, draft: Draft | undefined, confirmable: boolean): Row {
  const loaded = draft?.loaded ?? line;
  // « Présent » is proposed on screen only: nothing is recorded before the button.
  const proposed =
    confirmable && line.state === "REGISTERED" && line.canBePresent ? "PRESENT" : line.state;
  const state = draft?.state ?? proposed;
  const hours = draft?.hours ?? hoursText(loaded.minutes);
  const typed = hours === hoursText(loaded.minutes) ? loaded.minutes : hours.trim() || null;
  return {
    line,
    loaded,
    state,
    role: draft?.role ?? line.role,
    hours,
    minutes: state === "PRESENT" ? typed : null,
  };
}

const toSave = ({ line, state, role, minutes }: Row) =>
  state !== line.state || role !== line.role || minutes !== line.minutes;

const plural = (n: number, word: string) => `${String(n)} ${word}${n > 1 ? "s" : ""}`;

/** « Confirmer : 3 présents, 1 absent », or « Enregistrer » without any presence. */
function buttonLabel(rows: Row[]): string {
  const count = (state: MissionAttendanceState) => rows.filter((r) => r.state === state).length;
  const present = count("PRESENT");
  const absent = count("ABSENT");
  const parts = [present && plural(present, "présent"), absent && plural(absent, "absent")];
  const text = parts.filter(Boolean).join(", ");
  return text ? `Confirmer : ${text}` : "Enregistrer";
}

/** Refusal of the service (`staleList`): only fresh values can be saved. */
const STALE_LIST = "La liste a changé. Recharge la page.";

/** Said when there is nothing to save. */
function upToDate(rows: Row[], confirmable: boolean): string {
  const left = confirmable ? rows.filter((r) => r.state === "REGISTERED").length : 0;
  if (left === 0) return "La liste est à jour.";
  return left === 1
    ? "Il reste 1 personne à marquer absente ou à retirer de la liste."
    : `Il reste ${String(left)} personnes à marquer absentes ou à retirer de la liste.`;
}

/**
 * The people of a mission. From its day: « Présent » or « Absent » for each,
 * then one button. Before: the role only. Only the lines to record are sent,
 * each with the values loaded, so that the server refuses to write over
 * somebody else.
 */
export function AttendanceForm({
  missionId,
  durationMinutes,
  confirmable,
  lines,
}: {
  missionId: string;
  durationMinutes: number;
  /** From the day of the mission. */
  confirmable: boolean;
  lines: AttendanceLine[];
}) {
  const router = useRouter();
  const { pending, feedback, errorOf, run, reset } = useFormAction<unknown>();
  const [drafts, setDrafts] = useState<Partial<Record<string, Draft>>>({});
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [sentIds, setSentIds] = useState<string[]>([]);
  // Saved or reloading, but the page still holds the old values: they come with the next `lines`.
  const [stale, setStale] = useState(false);
  const [seen, setSeen] = useState(lines);
  if (lines !== seen) {
    setSeen(lines);
    if (stale) {
      setStale(false);
      setDrafts({});
    }
  }
  const formRef = useRef<HTMLFormElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const busy = pending || stale;

  // The button or the row that had the focus may be gone: the focus goes to the
  // message, or to the first wrong field.
  useEffect(() => {
    if (feedback?.tone === "ok" && !stale) messageRef.current?.focus({ preventScroll: true });
    if (feedback?.tone === "danger" && !busy)
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [feedback, stale, busy]);

  const rows = lines.map((line) => toRow(line, drafts[line.id], confirmable));
  const changed = rows.filter(toSave);
  const change = (line: AttendanceLine, patch: Omit<Draft, "loaded">) => {
    setDrafts((all) => ({ ...all, [line.id]: { loaded: line, ...all[line.id], ...patch } }));
    reset();
  };

  const reload = () => {
    reset();
    setStale(true);
    router.refresh();
  };

  const save = () => {
    if (busy || changed.length === 0) return;
    const ids = changed.map((r) => r.line.id);
    setSentIds(ids);
    run(
      async () => {
        const result = await saveAttendanceAction({
          missionId,
          lines: changed.map(({ line, loaded, state, role, minutes }) => ({
            attendanceId: line.id,
            from: loaded.state,
            fromRole: loaded.role,
            fromMinutes: loaded.minutes,
            state,
            role,
            minutes,
          })),
        });
        if (!result.ok && result.fieldErrors) {
          const wrong = ids.filter((_, i) => result.fieldErrors?.[`lines.${String(i)}.minutes`]);
          setOpened((now) => new Set([...now, ...wrong]));
        }
        return result;
      },
      {
        success: confirmable ? "Présences enregistrées." : "Changements enregistrés.",
        onSuccess: () => {
          setStale(true);
        },
      },
    );
  };

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {/* The scroll margin keeps the focused control above the bar. */}
      <fieldset disabled={busy} className="min-w-0 [&_:is(a,button,input)]:scroll-mb-24">
        <legend className="sr-only">Personnes sur la liste</legend>
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((row) => (
            <AttendanceRow
              key={row.line.id}
              row={row}
              confirmable={confirmable}
              durationMinutes={durationMinutes}
              open={opened.has(row.line.id)}
              onToggle={() => {
                setOpened((now) => {
                  const next = new Set(now);
                  if (!next.delete(row.line.id)) next.add(row.line.id);
                  return next;
                });
              }}
              error={errorOf(`lines.${String(sentIds.indexOf(row.line.id))}.minutes`)}
              onChange={(patch) => {
                change(row.line, patch);
              }}
              onRemove={() => {
                run(() => removeFromMissionAction({ missionId, attendanceId: row.line.id }), {
                  success: `${row.line.name} n'est plus sur la liste.`,
                });
              }}
            />
          ))}
        </ul>
      </fieldset>
      <div
        className={cn(
          "z-30 mx-auto mt-4 flex w-full max-w-md flex-col gap-2 rounded-panel bg-surface",
          // Above the floating menu while there is something to save or to read.
          (changed.length > 0 || feedback) &&
            "sticky bottom-[calc(84px+env(safe-area-inset-bottom))] p-2 shadow-pop lg:bottom-6 [@media(max-height:320px)]:static",
        )}
      >
        {feedback ? (
          <div
            ref={messageRef}
            tabIndex={-1}
            role={feedback.tone === "ok" ? "status" : "alert"}
            className={cn(
              "rounded-inner px-4 py-2.5 text-center text-small font-semibold text-ink focus-ring",
              feedback.tone === "ok" ? "bg-band" : "bg-danger-soft",
            )}
          >
            {feedback.text}
          </div>
        ) : (
          changed.length === 0 && (
            <p className="text-center text-small text-ink">{upToDate(rows, confirmable)}</p>
          )
        )}
        {feedback?.text === STALE_LIST && (
          <Button variant="outline" size="lg" className="w-full" onClick={reload}>
            Recharger
          </Button>
        )}
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={busy || changed.length === 0}
        >
          {buttonLabel(rows)}
        </Button>
      </div>
    </form>
  );
}

/** Why somebody cannot be marked present (`canBePresent`). */
function impossibleReason({ personStatus }: AttendanceLine, confirmable: boolean) {
  if (personStatus === "CANDIDATE") return "Cette personne est de nouveau candidate.";
  if (personStatus !== "LEFT") return null;
  return confirmable
    ? "Cette personne n'était plus bénévole à cette date."
    : "Cette personne ne sera plus bénévole à cette date.";
}

function AttendanceRow({
  row,
  confirmable,
  durationMinutes,
  open,
  onToggle,
  error,
  onChange,
  onRemove,
}: {
  row: Row;
  confirmable: boolean;
  durationMinutes: number;
  open: boolean;
  onToggle: () => void;
  error: string | undefined;
  onChange: (patch: Omit<Draft, "loaded">) => void;
  onRemove: () => void;
}) {
  const { line, state, role, hours, minutes } = row;
  const impossible = !line.canBePresent && line.state !== "PRESENT";
  const reason =
    impossible && line.state === "REGISTERED" ? impossibleReason(line, confirmable) : null;
  const understood = parseDuration(hours);
  const facts = [
    line.archived && "Fiche archivée",
    line.personStatus !== "ACTIVE" && PERSON_STATUS_LABELS[line.personStatus],
    role === "TRAINEE" && MISSION_ROLE_LABELS.TRAINEE,
    minutes !== null && understood !== null && formatDuration(understood),
  ].filter(Boolean);
  const options = confirmable ? "Heures ou rôle" : "Rôle";
  const panelId = `options-${line.id}`;
  const remove = (
    <ConfirmButton
      trigger={
        <Button variant="ghost" size="sm" leftIcon={<UserMinus className="size-4" aria-hidden />}>
          Retirer de la liste<span className="sr-only">, {line.name}</span>
        </Button>
      }
      title={`Retirer ${line.name} de cette mission ?`}
      description="Tu pourras ajouter cette personne à nouveau."
      confirmLabel="Retirer de la liste"
      onConfirm={onRemove}
    />
  );
  return (
    <li className="flex flex-col gap-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-32 flex-col">
          <Link
            href={`/benevoles/${line.ref}`}
            className="inline-flex min-h-11 w-fit items-center rounded-inner font-semibold break-words text-ink underline-offset-4 focus-ring hover:underline"
          >
            {line.name}
          </Link>
          {facts.length > 0 && <p className="text-small text-ink">{facts.join(", ")}</p>}
        </div>
        {confirmable && (
          <Choices
            label={line.name}
            name={`state-${line.id}`}
            value={state}
            options={
              impossible
                ? [["ABSENT", MISSION_ATTENDANCE_STATE_LABELS.ABSENT]]
                : [
                    ["PRESENT", MISSION_ATTENDANCE_STATE_LABELS.PRESENT],
                    ["ABSENT", MISSION_ATTENDANCE_STATE_LABELS.ABSENT],
                  ]
            }
            onChange={(next) => {
              onChange({ state: next });
            }}
          />
        )}
      </div>
      {reason && <p className="text-small text-ink">{reason}</p>}
      <div className="-ml-4 flex flex-wrap">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={onToggle}
          rightIcon={
            <ChevronDown
              aria-hidden="true"
              className={cn("size-4 transition-transform", open && "rotate-180")}
            />
          }
        >
          {options}
          <span className="sr-only">, {line.name}</span>
        </Button>
        {impossible && remove}
      </div>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={`${options}, ${line.name}`}
          className="flex flex-col gap-4 rounded-inner bg-band p-4"
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-small font-medium text-ink" aria-hidden="true">
              Rôle
            </span>
            <Choices
              label={`Rôle, ${line.name}`}
              name={`role-${line.id}`}
              value={role}
              options={[
                ["VOLUNTEER", MISSION_ROLE_LABELS.VOLUNTEER],
                ["TRAINEE", MISSION_ROLE_LABELS.TRAINEE],
              ]}
              onChange={(next) => {
                onChange({ role: next });
              }}
              onBand
            />
          </div>
          {confirmable && state === "PRESENT" && (
            <Field
              label="Heures"
              htmlFor={`hours-${line.id}`}
              className="max-w-xs"
              hint={
                hours.trim() === ""
                  ? `Laisse vide pour ${formatDuration(durationMinutes)}, la durée de la mission.`
                  : understood === null
                    ? "Exemple : 8 h ou 1 h 30."
                    : `Durée comprise : ${formatDuration(understood)}`
              }
              {...(error && { error })}
            >
              <Input
                value={hours}
                autoComplete="off"
                onChange={(event) => {
                  onChange({ hours: event.target.value });
                }}
              />
            </Field>
          )}
          {!impossible && <div className="-ml-4">{remove}</div>}
        </div>
      )}
    </li>
  );
}

/** A short single choice as pills of 44 px: real radio inputs, named after the person. */
function Choices<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
  onBand = false,
}: {
  label: string;
  name: string;
  value: string;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  /** On the pale green: the pills not chosen are white. */
  onBand?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex shrink-0 gap-2">
      {options.map(([option, text]) => (
        <label
          key={option}
          className={cn(
            filterClasses(value === option),
            "relative press has-[:disabled]:cursor-default has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
            onBand && value !== option && "bg-surface",
          )}
        >
          <input
            type="radio"
            className="sr-only"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => {
              onChange(option);
            }}
          />
          <SteadyLabel>{text}</SteadyLabel>
        </label>
      ))}
    </div>
  );
}
