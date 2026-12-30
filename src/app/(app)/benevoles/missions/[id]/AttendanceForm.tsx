"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, UserMinus } from "lucide-react";
import { useFormAction, type FormFeedback } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field, Select } from "@/components/ui/Field";
import type { MissionAttendanceState } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import {
  MISSION_ATTENDANCE_STATE_LABELS,
  MISSION_ROLE_LABELS,
  PERSON_STATUS_LABELS,
} from "@/lib/labels";
import {
  asksReload,
  engagementMinutes,
  formatDuration,
  formatHours,
  outsideMission,
} from "@/lib/missions";
import type { AttendanceLine } from "@/server/services/missions";
import { ConfirmButton } from "../../../(aujourdhui)/ConfirmButton";
import { removeFromMissionAction, saveAttendanceAction } from "../actions";
import {
  useAttendanceDrafts,
  validDrafts,
  type AttendanceDraft,
  type KeptChoices,
  type RoleChoice,
} from "../AttendanceDrafts";
import { Choices } from "../Choices";
import { engagementText, HoursFields, oldLengthNote, type TypedHours } from "../HoursFields";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { personHref } from "@/lib/personTabs";

/** Wrong hours of one line, by field. */
interface HoursErrors {
  start: string | undefined;
  end: string | undefined;
}

/** A line as shown: the choices over the values of the page. */
interface Row {
  line: AttendanceLine;
  loaded: AttendanceLine;
  state: MissionAttendanceState;
  role: RoleChoice;
  /** As shown: typed, otherwise hers, otherwise the mission's. */
  hours: TypedHours;
  /** What is sent, and null for none of her own: `{ startTime, endTime }`. */
  own: OwnHours;
  /** Her length noted before is dropped for the time of the mission. */
  asMission: boolean;
}

/** The hours of the mission; an old one may have only its length. */
interface MissionHours {
  startTime: string | null;
  endTime: string | null;
  durationMinutes: number;
}
type OwnHours = Pick<AttendanceLine, "startTime" | "endTime">;

const roleOf = (line: AttendanceLine): RoleChoice => ({
  role: line.role,
  roleReferenceId: line.precise?.id ?? null,
});
const sameRole = (a: RoleChoice, b: RoleChoice) =>
  a.role === b.role && a.roleReferenceId === b.roleReferenceId;
/** The value of the list: a precise role is told by its id. */
const roleValue = (r: RoleChoice) => r.roleReferenceId ?? r.role;
const toRole = (value: string): RoleChoice =>
  value === "VOLUNTEER" || value === "TRAINEE"
    ? { role: value, roleReferenceId: null }
    : { role: "VOLUNTEER", roleReferenceId: value };

const NONE: OwnHours = { startTime: null, endTime: null };
const sameHours = (a: TypedHours, b: TypedHours) => a.start === b.start && a.end === b.end;
const sameOwn = (a: OwnHours, b: OwnHours) =>
  a.startTime === b.startTime && a.endTime === b.endTime;
/** Present with a length noted before, and no hours to show. */
const hasOldLength = (line: AttendanceLine) => line.minutes !== null && line.startTime === null;

/** The hours of a line nobody touched. An old length is not the mission's: nothing is proposed. */
function hoursOf(line: AttendanceLine, mission: MissionHours): TypedHours {
  if (hasOldLength(line)) return { start: "", end: "" };
  const { startTime, endTime } = line.startTime !== null || !mission.endTime ? line : mission;
  return { start: startTime ?? "", end: endTime ?? "" };
}

/** The hours typed, as they are sent: none when they are as loaded without any, or both empty. */
function toOwn(hours: TypedHours, loaded: AttendanceLine, mission: MissionHours): OwnHours {
  if (sameHours(hours, hoursOf(loaded, mission)))
    return { startTime: loaded.startTime, endTime: loaded.endTime };
  return { startTime: hours.start || null, endTime: hours.end || null };
}

function toRow(
  line: AttendanceLine,
  draft: AttendanceDraft | undefined,
  confirmable: boolean,
  mission: MissionHours,
): Row {
  const loaded = draft?.loaded ?? line;
  // « Présent » is proposed on screen only: nothing is recorded before the button.
  const proposed =
    confirmable && line.state === "REGISTERED" && line.canBePresent ? "PRESENT" : line.state;
  // Before the day, a state kept from an earlier date of the mission would be refused.
  const state = (confirmable ? draft?.state : undefined) ?? proposed;
  const hours = draft?.hours ?? hoursOf(loaded, mission);
  const asMission = state === "PRESENT" && hasOldLength(loaded) && draft?.asMission === true;
  return {
    line,
    loaded,
    state,
    role: draft?.role ?? roleOf(line),
    hours,
    own: state === "PRESENT" && !asMission ? toOwn(hours, loaded, mission) : NONE,
    asMission,
  };
}

const toSave = ({ line, state, role, own, asMission }: Row) =>
  asMission || state !== line.state || !sameRole(role, roleOf(line)) || !sameOwn(own, line);

/** Own hours about to be saved, far from those of the mission: most often a slip. */
const toAskAbout = ({ line, own }: Row, mission: MissionHours) =>
  !sameOwn(own, line) && outsideMission(own, mission);

/**
 * The choices kept on fresh lines (`validDrafts`), and the people whose choice
 * is lost while the page shows something else, or nothing. Those already named
 * stay so, as long as they are on the list.
 */
function settleDrafts(
  { drafts, lost: before }: KeptChoices,
  lines: AttendanceLine[],
  confirmable: boolean,
  mission: MissionHours,
): KeptChoices {
  const kept = validDrafts(drafts, lines, confirmable);
  // Own hours equal to those of the mission are stored as none, and so are empty ones.
  const stored = ({ start, end }: TypedHours) =>
    start === (mission.startTime ?? "") && end === (mission.endTime ?? "") ? "" : start + end;
  const shown = (line: AttendanceLine, draft: AttendanceDraft) => {
    const row = toRow(line, kept[line.id], confirmable, mission);
    return (
      (draft.state ?? row.state) === row.state &&
      sameRole(draft.role ?? row.role, row.role) &&
      (!draft.asMission || draft.state === "ABSENT" || row.asMission || line.minutes === null) &&
      (draft.hours === undefined ||
        draft.state === "ABSENT" ||
        (row.state === "PRESENT" && stored(draft.hours) === stored(row.hours)))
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
  hours: mission,
  confirmable,
  lines,
}: {
  missionId: string;
  /** Those of the mission. */
  hours: MissionHours;
  /** From the day of the mission. */
  confirmable: boolean;
  lines: AttendanceLine[];
}) {
  const router = useRouter();
  const { pending, feedback, run, reset } = useFormAction<unknown>();
  const store = useAttendanceDrafts();
  const settle = (all: KeptChoices) => settleDrafts(all, lines, confirmable, mission);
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
  const [errors, setErrors] = useState<Partial<Record<string, HoursErrors>>>({});
  // The page still holds the old values: the new ones come with the next `lines`.
  const [stale, setStale] = useState<false | "saved" | "reloading">(false);
  const [seen, setSeen] = useState(lines);
  /** « Confirmer » was pressed: hours far from the mission's are asked about first. */
  const [asked, setAsked] = useState(false);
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

  const rows = lines.map((line) => toRow(line, drafts[line.id], confirmable, mission));
  const changed = rows.filter(toSave);
  const far = asked ? changed.filter((r) => toAskAbout(r, mission)) : [];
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
    setAsked(false);
    // The role alone corrects nothing: wrong hours stay marked, as those of the others do.
    const { [line.id]: own, ...others } = errors;
    const left = patch.role === undefined ? others : errors;
    if (own !== undefined) setErrors(left);
    if (Object.keys(left).length === 0) reset();
  };

  const reload = () => {
    reset();
    setErrors({});
    setAsked(false);
    setStale("reloading");
    router.refresh();
  };

  const confirm = () => {
    if (busy || changed.length === 0) return;
    if (!changed.some((r) => toAskAbout(r, mission))) {
      save();
      return;
    }
    reset();
    setToCheck(false);
    setAsked(true);
  };

  const save = () => {
    if (busy) return;
    const ids = changed.map((r) => r.line.id);
    setToCheck(false);
    setAsked(false);
    run(
      async () => {
        const result = await saveAttendanceAction({
          missionId,
          lines: changed.map(({ line, loaded, state, role, own, asMission }) => ({
            attendanceId: line.id,
            from: loaded.state,
            fromRole: loaded.role,
            fromRoleReferenceId: loaded.precise?.id ?? null,
            fromStartTime: loaded.startTime,
            fromEndTime: loaded.endTime,
            fromMinutes: loaded.minutes,
            state,
            ...role,
            ...own,
            ...(asMission && { asMission }),
          })),
        });
        const wrong = result.ok ? undefined : result.fieldErrors;
        const found = ids.flatMap((id, i) => {
          const start = wrong?.[`lines.${String(i)}.startTime`]?.[0];
          const end = wrong?.[`lines.${String(i)}.endTime`]?.[0];
          return start || end ? [[id, { start, end }] as const] : [];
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
        className={cn(
          "mb-4 min-w-0",
          aboveStickyBar(message !== null || lostNote !== null || far.length > 0),
        )}
      >
        <legend className="sr-only">Personnes sur la liste</legend>
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((row) => (
            <AttendanceRow
              key={row.line.id}
              row={row}
              confirmable={confirmable}
              mission={mission}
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
        {feedback?.tone === "danger" && asksReload(feedback.text) && (
          <Button variant="outline" size="lg" className="w-full" onClick={reload}>
            Recharger
          </Button>
        )}
        {far.length > 0 ? (
          <FarHours rows={far} mission={mission} onAccept={save} />
        ) : (
          <Button
            size="lg"
            className="w-full"
            onClick={confirm}
            loading={busy}
            disabled={busy || changed.length === 0}
          >
            {buttonLabel(rows)}
          </Button>
        )}
      </StickyBar>
    </form>
  );
}

/** So that the bar never covers a phone. */
const FAR_SHOWN = 3;

/** Asks, before the save, about hours far from those of the mission. Nothing is refused. */
function FarHours({
  rows,
  mission: { startTime, endTime, durationMinutes },
  onAccept,
}: {
  rows: Row[];
  mission: MissionHours;
  onAccept: () => void;
}) {
  // It takes the place of the button used: the focus must not be lost.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, []);
  const more = rows.length - FAR_SHOWN;
  return (
    <>
      <div
        ref={box}
        tabIndex={-1}
        role="alert"
        className="flex flex-col gap-1 rounded-inner bg-warn-soft px-4 py-2.5 text-small text-ink focus-ring"
      >
        <p className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          Vérifie ces heures.
        </p>
        <ul>
          {rows.slice(0, FAR_SHOWN).map(({ line, own }) => (
            <li key={line.id}>
              {line.name} : {formatHours(own.startTime ?? "", own.endTime ?? "")},{" "}
              {formatDuration(engagementMinutes(own.startTime, own.endTime) ?? 0)}.
            </li>
          ))}
          {more > 0 && <li>Et {plural(more, "autre")}.</li>}
        </ul>
        <p>
          {startTime && endTime
            ? `La mission est de ${formatHours(startTime, endTime)}.`
            : `La mission dure ${formatDuration(durationMinutes)}.`}
        </p>
      </div>
      <Button size="lg" className="w-full" onClick={onAccept}>
        Enregistrer quand même
      </Button>
    </>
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
  mission,
  open,
  onToggle,
  error,
  onChange,
  onRemove,
}: {
  row: Row;
  confirmable: boolean;
  mission: MissionHours;
  open: boolean;
  onToggle: () => void;
  error: HoursErrors | undefined;
  onChange: (patch: Omit<AttendanceDraft, "loaded">) => void;
  onRemove: () => void;
}) {
  const { line, loaded, state, role, hours, own, asMission } = row;
  const impossible = !line.canBePresent && line.state !== "PRESENT";
  const reason =
    impossible && line.state === "REGISTERED" ? impossibleReason(line, confirmable) : null;
  const recorded = !confirmable || line.state !== "REGISTERED";
  const unsaved = !recorded ? "À confirmer" : toSave(row) ? "Pas encore enregistré" : null;
  const { startTime, endTime } = own;
  const minutes = engagementMinutes(startTime, endTime);
  const present = state === "PRESENT";
  const facts = [
    line.archived && "Fiche archivée",
    line.personStatus !== "ACTIVE" && PERSON_STATUS_LABELS[line.personStatus],
    role.role === "TRAINEE" && MISSION_ROLE_LABELS.TRAINEE,
    line.roles.find((r) => r.id === role.roleReferenceId)?.label,
    startTime && endTime && minutes !== null
      ? `${formatHours(startTime, endTime)}, ${formatDuration(minutes)}`
      : present &&
          !asMission &&
          startTime === endTime &&
          hasOldLength(loaded) &&
          loaded.minutes !== null
        ? formatDuration(loaded.minutes)
        : null,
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
          <Field label="Rôle" className="max-w-sm">
            <Select
              value={roleValue(role)}
              onChange={(e) => {
                onChange({ role: toRole(e.target.value) });
              }}
            >
              <option value="VOLUNTEER">{MISSION_ROLE_LABELS.VOLUNTEER}</option>
              <option value="TRAINEE">{MISSION_ROLE_LABELS.TRAINEE}</option>
              {line.roles.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          {confirmable && present && hasOldLength(loaded) && (
            <Checkbox
              className="-ml-2 max-w-sm"
              label={`Compter le temps de la mission : ${formatDuration(mission.durationMinutes)}`}
              checked={asMission}
              onChange={(e) => {
                onChange({ asMission: e.target.checked });
              }}
            />
          )}
          {confirmable && present && !asMission && (
            <HoursFields
              value={hours}
              onChange={(next) => {
                onChange({ hours: next });
              }}
              errors={error ?? {}}
              note={
                loaded.minutes !== null && hasOldLength(loaded)
                  ? oldLengthNote(loaded.minutes)
                  : `Laisse vide pour les heures de la mission : ${engagementText(mission.durationMinutes)}.`
              }
              className="max-w-sm"
            />
          )}
          {!impossible && <div className="-ml-4">{remove}</div>}
        </div>
      )}
    </li>
  );
}
