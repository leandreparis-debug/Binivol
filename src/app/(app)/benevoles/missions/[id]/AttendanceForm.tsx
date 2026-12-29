"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, UserMinus } from "lucide-react";
import { useFormAction, type FormFeedback } from "@/components/person/useFormAction";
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
import { formatDuration, parseDuration, RELOAD_REFUSALS } from "@/lib/missions";
import type { AttendanceLine } from "@/server/services/missions";
import { ConfirmButton } from "../../../(aujourdhui)/ConfirmButton";
import { removeFromMissionAction, saveAttendanceAction } from "../actions";
import {
  useAttendanceDrafts,
  validDrafts,
  type AttendanceDraft,
  type KeptChoices,
} from "../AttendanceDrafts";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { personHref } from "@/lib/personTabs";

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

function toRow(
  line: AttendanceLine,
  draft: AttendanceDraft | undefined,
  confirmable: boolean,
): Row {
  const loaded = draft?.loaded ?? line;
  // « Présent » is proposed on screen only: nothing is recorded before the button.
  const proposed =
    confirmable && line.state === "REGISTERED" && line.canBePresent ? "PRESENT" : line.state;
  // Before the day, a state kept from an earlier date of the mission would be refused.
  const state = (confirmable ? draft?.state : undefined) ?? proposed;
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

/**
 * The choices kept on fresh lines (`validDrafts`), and the people whose choice
 * is lost while the page shows something else, or nothing. Those already named
 * stay so, as long as they are on the list.
 */
function settleDrafts(
  { drafts, lost: before }: KeptChoices,
  lines: AttendanceLine[],
  confirmable: boolean,
  durationMinutes: number,
): KeptChoices {
  const kept = validDrafts(drafts, lines, confirmable);
  // Own hours equal to the duration of the mission are stored as none.
  const own = (hours: string) => {
    const minutes = hours.trim() === "" ? null : (parseDuration(hours) ?? hours);
    return minutes === durationMinutes ? null : minutes;
  };
  const shown = (line: AttendanceLine, draft: AttendanceDraft) => {
    const row = toRow(line, kept[line.id], confirmable);
    return (
      (draft.state ?? row.state) === row.state &&
      (draft.role ?? row.role) === row.role &&
      (draft.hours === undefined ||
        draft.state === "ABSENT" ||
        (row.state === "PRESENT" && own(draft.hours) === own(row.hours)))
    );
  };
  const present = new Set(lines.map((l) => l.id));
  const named = new Set(before.map((l) => l.id));
  const lost = [
    ...lines.filter((line) => {
      const draft = drafts[line.id];
      return named.has(line.id) || (draft !== undefined && !shown(line, draft));
    }),
    ...Object.values(drafts).flatMap((d) => (d && !present.has(d.loaded.id) ? [d.loaded] : [])),
  ].map(({ id, name }) => ({ id, name }));
  return { drafts: kept, lost };
}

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

const reloadRefusals: readonly string[] = Object.values(RELOAD_REFUSALS);

/** Said once the list is fresh again and no choice is lost. */
const checkNote = (toSend: boolean): FormFeedback => ({
  tone: "ok",
  text: toSend
    ? "La liste est à jour. Vérifie tes choix avant de confirmer."
    : "La liste est à jour.",
});

/** Said when there is nothing to save: `left` people still have no presence. */
function idleNote(left: number): string {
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
  const { pending, feedback, run, reset } = useFormAction<unknown>();
  const store = useAttendanceDrafts();
  const settle = (all: KeptChoices) => settleDrafts(all, lines, confirmable, durationMinutes);
  const [found] = useState(() => {
    const before = store.get(missionId);
    return before ? settle(before) : null;
  });
  const [drafts, setDrafts] = useState(found?.drafts ?? {});
  // Named until their line is corrected, or the list saved.
  const [lost, setLost] = useState(found?.lost ?? []);
  // Choices found again, or the list reloaded: they are to be checked.
  const [toCheck, setToCheck] = useState(found !== null);
  /** Taken off by the user: their choice is not one lost to somebody else. */
  const [takenOff, setTakenOff] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  /** Wrong hours, by line. */
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  // The page still holds the old values: the new ones come with the next `lines`.
  const [stale, setStale] = useState<false | "saved" | "reloading">(false);
  const [seen, setSeen] = useState(lines);
  if (lines !== seen) {
    setSeen(lines);
    const present = new Set(lines.map((l) => l.id));
    const others = Object.entries(drafts).filter(([id]) => present.has(id) || !takenOff.has(id));
    const fresh = settle(
      stale === "saved" ? { drafts: {}, lost: [] } : { drafts: Object.fromEntries(others), lost },
    );
    setDrafts(fresh.drafts);
    setLost(fresh.lost);
    if (stale) {
      setStale(false);
      setToCheck(stale === "reloading");
    }
  }
  const busy = pending || stale !== false;
  const formRef = useRefusalFocus(feedback, !busy);
  const messageRef = useRef<HTMLDivElement>(null);
  const reloading = useRef(false);

  useEffect(() => {
    // Saved: what is still on screen, until the page is fresh, is no longer a choice to keep.
    const waiting = Object.keys(drafts).length > 0 || lost.length > 0;
    if (waiting && stale !== "saved") store.set(missionId, { drafts, lost });
    else store.delete(missionId);
  }, [store, missionId, drafts, lost, stale]);

  // The button or the row that had the focus may be gone: the focus goes to the message.
  useEffect(() => {
    // Noted here, not on the click: an effect still waiting from before would use it up.
    if (stale === "reloading") reloading.current = true;
    if (busy) return;
    if (feedback?.tone === "ok" || reloading.current)
      messageRef.current?.focus({ preventScroll: true });
    reloading.current = false;
  }, [feedback, busy, stale]);

  const rows = lines.map((line) => toRow(line, drafts[line.id], confirmable));
  const changed = rows.filter(toSave);
  const left = confirmable ? rows.filter((r) => r.state === "REGISTERED").length : 0;
  const lostNote: FormFeedback | null =
    lost.length > 0
      ? {
          tone: "danger",
          text: `La liste a changé. Vérifie : ${lost.map((l) => l.name).join(", ")}.`,
        }
      : null;
  // Both can be said: « Anne n'est plus sur la liste. », and who is to be checked.
  const message = feedback ?? (toCheck && !lostNote ? checkNote(changed.length > 0) : null);
  const change = (line: AttendanceLine, patch: Omit<AttendanceDraft, "loaded">) => {
    setDrafts((all) => ({ ...all, [line.id]: { loaded: line, ...all[line.id], ...patch } }));
    setLost((all) => all.filter((l) => l.id !== line.id));
    setToCheck(false);
    // The role alone corrects nothing: wrong hours stay marked, as those of the others do.
    const { [line.id]: own, ...others } = errors;
    const left = patch.role === undefined ? others : errors;
    if (own !== undefined) setErrors(left);
    if (Object.keys(left).length === 0) reset();
  };

  const reload = () => {
    reset();
    setErrors({});
    setStale("reloading");
    router.refresh();
  };

  const save = () => {
    if (busy || changed.length === 0) return;
    const ids = changed.map((r) => r.line.id);
    setToCheck(false);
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
        const wrong = result.ok ? undefined : result.fieldErrors;
        const found = ids.flatMap((id, i) => {
          const message = wrong?.[`lines.${String(i)}.minutes`]?.[0];
          return message ? [[id, message] as const] : [];
        });
        setErrors(Object.fromEntries(found));
        setOpened((now) => new Set([...now, ...found.map(([id]) => id)]));
        return result;
      },
      {
        success: confirmable ? "Présences enregistrées." : "Changements enregistrés.",
        // The same save sent twice changes nothing more.
        lost: "Connexion perdue. On ne sait pas si c'est enregistré. Réessaie.",
        onSuccess: () => {
          // Now, and not with the next `lines`: the user may be leaving the page.
          store.delete(missionId);
          setLost([]);
          setStale("saved");
        },
      },
    );
  };

  return (
    <form
      ref={formRef}
      noValidate
      // Enter in a field never confirms a whole list: only the button does.
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <fieldset
        disabled={busy}
        className={cn("mb-4 min-w-0", aboveStickyBar(message !== null || lostNote !== null))}
      >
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
              error={errors[row.line.id]}
              onChange={(patch) => {
                change(row.line, patch);
              }}
              onRemove={() => {
                setTakenOff((all) => new Set([...all, row.line.id]));
                run(() => removeFromMissionAction({ missionId, attendanceId: row.line.id }), {
                  success: `${row.line.name} n'est plus sur la liste.`,
                  onSuccess: () => {
                    setDrafts(({ [row.line.id]: _, ...others }) => others);
                    setLost((all) => all.filter((l) => l.id !== row.line.id));
                  },
                });
              }}
            />
          ))}
        </ul>
      </fieldset>
      <StickyBar floating={changed.length > 0 || message !== null || lostNote !== null}>
        {lostNote && <BarMessage ref={message ? undefined : messageRef} message={lostNote} />}
        {message && <BarMessage ref={messageRef} message={message} data-form-message="" />}
        {changed.length === 0 && ((!message && !lostNote) || left > 0) && (
          <p className="text-center text-small text-ink">{idleNote(left)}</p>
        )}
        {feedback && reloadRefusals.includes(feedback.text) && (
          <Button variant="outline" size="lg" className="w-full" onClick={reload}>
            Recharger
          </Button>
        )}
        <Button
          size="lg"
          className="w-full"
          onClick={save}
          loading={busy}
          disabled={busy || changed.length === 0}
        >
          {buttonLabel(rows)}
        </Button>
      </StickyBar>
    </form>
  );
}

/** A message of the bar, which can take the focus. */
function BarMessage({
  message: { tone, text },
  ...props
}: { message: FormFeedback } & React.ComponentProps<"div">) {
  return (
    <div
      {...props}
      tabIndex={-1}
      role={tone === "ok" ? "status" : "alert"}
      className={cn(
        "rounded-inner px-4 py-2.5 text-center text-small font-semibold text-ink focus-ring",
        tone === "ok" ? "bg-band" : "bg-danger-soft",
      )}
    >
      {text}
    </div>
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
  onChange: (patch: Omit<AttendanceDraft, "loaded">) => void;
  onRemove: () => void;
}) {
  const { line, state, role, hours, minutes } = row;
  const impossible = !line.canBePresent && line.state !== "PRESENT";
  const reason =
    impossible && line.state === "REGISTERED" ? impossibleReason(line, confirmable) : null;
  const recorded = !confirmable || line.state !== "REGISTERED";
  const unsaved = !recorded ? "À confirmer" : toSave(row) ? "Pas encore enregistré" : null;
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
        <Button
          aria-label={`Retirer de la liste, ${line.name}`}
          variant="ghost"
          size="sm"
          leftIcon={<UserMinus className="size-4" aria-hidden />}
        >
          Retirer de la liste
        </Button>
      }
      title={`Retirer ${line.name} de cette mission ?`}
      description="Tu pourras ajouter cette personne à nouveau."
      confirmLabel="Retirer de la liste"
      onConfirm={onRemove}
    />
  );
  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <div className="flex min-w-0 flex-1 basis-32 flex-col">
          <Link
            href={personHref(line.ref)}
            className="inline-flex min-h-11 w-fit items-center rounded-inner font-semibold break-words text-ink underline-offset-4 focus-ring hover:underline"
          >
            {line.name}
          </Link>
          {facts.length > 0 && <p className="text-small text-ink">{facts.join(", ")}</p>}
          {unsaved && <p className="text-small font-semibold text-ink">{unsaved}</p>}
          {reason && <p className="text-small text-ink">{reason}</p>}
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
        <div
          className={cn("-mr-4 flex flex-wrap", confirmable && "max-sm:-ml-4 max-sm:basis-full")}
        >
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${options}, ${line.name}`}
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
          </Button>
          {impossible && remove}
        </div>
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
                    : `Soit ${formatDuration(understood)}`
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
