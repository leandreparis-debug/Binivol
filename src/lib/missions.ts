import { z } from "zod";
import {
  MissionAttendanceState,
  MissionOrganizer,
  MissionRole,
  MissionType,
  type PersonStatus,
} from "@/generated/prisma/enums";
import { formatDayWithWeekday } from "@/lib/dates";
import { MISSION_ORGANIZER_LABELS } from "@/lib/labels";

/**
 * Rules and inputs of the missions (/benevoles/missions). Pure and
 * client-safe. Days are `Date`s at 00:00 UTC (the shape of `@db.Date`), and
 * `today` is the Paris day (`toParisDay()`), always passed in.
 */

export const MISSION_NAME_MAX = 120;
export const MISSION_PLACE_MAX = 120;
export const MISSION_REASON_MAX = 500;
export const ORGANIZER_OTHER_MAX = 60;

/** Refusals of a save that only fresh values can solve: the page offers to reload. */
export const RELOAD_REFUSALS = {
  STALE_LIST: "La liste a changé. Recharge la page.",
  CANNOT_BE_PRESENT: "Une personne de la liste ne peut pas être notée présente à cette date.",
  CANCELLED: "Cette mission est annulée.",
  /** Said after the names (`roleNotHeld`). */
  ROLE_NOT_HELD: "ce rôle n'est plus possible à cette date. Recharge la page.",
} as const;

/** « Anne Démo : ce rôle n'est plus possible à cette date. Recharge la page. » */
export const roleNotHeld = (names: readonly string[]) =>
  `${names.join(", ")} : ${RELOAD_REFUSALS.ROLE_NOT_HELD}`;

export const asksReload = (refusal: string) =>
  Object.values(RELOAD_REFUSALS).some((text) => refusal.endsWith(text));

/** The filters by type: the `?type=` of the address and the label. « Tout » comes first. */
export const MISSION_TYPE_FILTERS: {
  type: MissionType | null;
  param: string | null;
  label: string;
}[] = [
  { type: null, param: null, label: "Tout" },
  { type: "POSTE", param: "poste", label: "Postes" },
  { type: "RESEAU", param: "reseau", label: "Réseaux" },
  { type: "URGENCE", param: "urgence", label: "Urgences" },
  { type: "AUTRE", param: "autre", label: "Autres" },
];

/** The filters by organizer: the `?pour=` of the address and the label. */
export const MISSION_ORGANIZER_FILTERS: {
  organizer: MissionOrganizer | null;
  param: string | null;
  label: string;
}[] = [
  { organizer: null, param: null, label: "Toutes" },
  { organizer: "UL_VERSAILLES", param: "ul", label: MISSION_ORGANIZER_LABELS.UL_VERSAILLES },
  { organizer: "DT78", param: "dt78", label: MISSION_ORGANIZER_LABELS.DT78 },
  { organizer: "AUTRE", param: "autre", label: MISSION_ORGANIZER_LABELS.AUTRE },
];

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export type MissionStatus = "CANCELLED" | "UPCOMING" | "TO_CONFIRM" | "DONE";

/** Status of a mission: computed, never stored. The counts ignore removed lines. */
export function missionStatus(
  m: { date: Date; cancelledAt: Date | null; registered: number; present: number; absent: number },
  today: Date,
): MissionStatus {
  if (m.cancelledAt) return "CANCELLED";
  if (m.date > today) return "UPCOMING";
  if (m.registered > 0) return "TO_CONFIRM";
  const isToday = m.date.getTime() === today.getTime();
  return isToday && m.present + m.absent === 0 ? "UPCOMING" : "DONE";
}

/** State of the people added: « Qui était là ? » before today, « Qui est inscrit ? » from today. */
export function defaultAttendanceState(date: Date, today: Date): "REGISTERED" | "PRESENT" {
  return date < today ? "PRESENT" : "REGISTERED";
}

/** Who can be noted present: not a candidate, not gone before the mission. Archived since: yes. */
export function canBePresent(
  p: { status: PersonStatus; leftAt: Date | null },
  date: Date,
): boolean {
  if (p.status === "CANDIDATE") return false;
  return p.status !== "LEFT" || (p.leftAt !== null && p.leftAt >= date);
}

/** Who can be added: somebody not archived who can be noted present. */
export function canJoinMission(
  p: { status: PersonStatus; archived: boolean; leftAt: Date | null },
  date: Date,
): boolean {
  return !p.archived && canBePresent(p, date);
}

// ---------------------------------------------------------------------------
// Hours
// ---------------------------------------------------------------------------

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const minuteOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/**
 * The commitment time, in minutes: the only computation of it. An end before
 * the start is the next day. Null when an hour is missing or wrong, or when
 * both are the same. These are the hours of the clock: 22:00 to 06:00 is 8 h
 * every night, the two when the clocks change included. The database refuses
 * any other value (`missions_engagement`, `mission_attendances_engagement`).
 */
export function engagementMinutes(
  start: string | null | undefined,
  end: string | null | undefined,
): number | null {
  if (!start || !end || !TIME.test(start) || !TIME.test(end) || start === end) return null;
  return (minuteOfDay(end) - minuteOfDay(start) + 1440) % 1440;
}

/** Both hours being right: does it end the day after? */
export const endsNextDay = (start: string, end: string) => end < start;

/** A person may come a little before, or leave a little after, without a question. */
const AROUND_MISSION = 60;

/**
 * Do these own hours fall more than an hour outside those of the mission? Only
 * a warning: 14:00 to 10:00 at a mission of the morning is most often a slip.
 * The day of own hours is not noted: the closest to the mission is taken. For
 * an old mission without hours, the lengths are compared.
 */
export function outsideMission(
  own: { startTime: string | null; endTime: string | null },
  mission: { startTime: string | null; endTime: string | null; durationMinutes: number },
): boolean {
  const length = engagementMinutes(own.startTime, own.endTime);
  if (length === null || !own.startTime) return false;
  if (!mission.startTime || !mission.endTime)
    return length > mission.durationMinutes + AROUND_MISSION;
  const early = minuteOfDay(mission.startTime) - minuteOfDay(own.startTime);
  return [-1440, 0, 1440].every((day) => {
    const before = early + day;
    const after = length - before - mission.durationMinutes;
    return Math.max(before, after) > AROUND_MISSION;
  });
}

/** « 8 h », « 1 h 30 », « 45 min ». */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} h` : `${String(h)} h ${String(m).padStart(2, "0")}`;
}

/** « 09:00 à 12:00 », « 19:00 à 07:00 le lendemain ». */
export const formatHours = (start: string, end: string) =>
  `${start} à ${end}${endsNextDay(start, end) ? " le lendemain" : ""}`;

/** « Samedi 24 octobre 2026 de 09:00 à 15:30 », as far as the hours are known. */
export function formatMissionWhen(m: {
  date: Date;
  startTime: string | null;
  endTime: string | null;
}): string {
  const day = formatDayWithWeekday(m.date);
  if (!m.startTime) return day;
  return m.endTime ? `${day} de ${formatHours(m.startTime, m.endTime)}` : `${day} à ${m.startTime}`;
}

/** Whose mission it is, the text typed for « Autre »; null for an old mission. */
export const organizerText = (m: {
  organizer: MissionOrganizer | null;
  organizerOther: string | null;
}): string | null => m.organizer && (m.organizerOther ?? MISSION_ORGANIZER_LABELS[m.organizer]);

// ---------------------------------------------------------------------------
// Inputs of the actions
// ---------------------------------------------------------------------------

const NO_START = "Donne l'heure de début.";
const NO_END = "Donne l'heure de fin.";
export const SAME_HOURS = "La fin est à la même heure que le début.";
const PEOPLE_MAX = 100;

const id = z.string().min(1).max(40);

/** One line of text: control characters and runs of spaces become one space. */
const cleanLine = (raw: string) => raw.replace(/[\p{Cc}\s]+/gu, " ").trim();

const requiredLine = (max: number, blank: string) =>
  z
    .string()
    .transform(cleanLine)
    .pipe(
      z
        .string()
        .min(1, blank)
        .max(max, `${String(max)} caractères au maximum.`),
    );

const optionalLine = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => cleanLine(v ?? "") || null)
    .pipe(
      z
        .string()
        .max(max, `${String(max)} caractères au maximum.`)
        .nullable(),
    );

/** `AAAA-MM-JJ`. A day that does not exist (31/02) is refused, never moved. */
const missionDay = z.string().transform((raw, ctx) => {
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(raw) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== raw
  ) {
    ctx.addIssue({ code: "custom", message: "Date invalide (JJ/MM/AAAA)." });
    return z.NEVER;
  }
  const year = date.getUTCFullYear();
  if (year < 2020 || year > 2100) {
    ctx.addIssue({ code: "custom", message: "Vérifie l'année." });
    return z.NEVER;
  }
  return date;
});

const time = z
  .string()
  .nullish()
  .transform((v) => (v ?? "").trim() || null)
  .pipe(z.string().regex(TIME, "Heure invalide. Exemple : 08:30.").nullable());

const requiredTime = (blank: string) =>
  time.transform((v, ctx) => {
    if (v !== null) return v;
    ctx.addIssue({ code: "custom", message: blank });
    return z.NEVER;
  });

const organizer = z.enum(MissionOrganizer, { error: "Choisis pour qui est la mission." });

const missionFields = z.object({
  type: z.enum(MissionType, { error: "Choisis un type de mission." }),
  name: requiredLine(MISSION_NAME_MAX, "Le nom est obligatoire."),
  /** `AAAA-MM-JJ`. */
  date: missionDay,
  startTime: requiredTime(NO_START),
  endTime: requiredTime(NO_END),
  organizer,
  organizerOther: optionalLine(ORGANIZER_OTHER_MAX),
  place: optionalLine(MISSION_PLACE_MAX),
});

const text = (v: unknown): v is string => typeof v === "string";

/** Checks across fields. A field refused on its own is neither a text nor null: no second error. */
const HOURS_RULES = [
  {
    field: "startTime",
    message: NO_START,
    wrong: (m: Record<string, unknown>) => m.startTime === null && text(m.endTime),
  },
  {
    field: "endTime",
    message: NO_END,
    wrong: (m: Record<string, unknown>) => m.endTime === null && text(m.startTime),
  },
  {
    field: "endTime",
    message: SAME_HOURS,
    wrong: (m: Record<string, unknown>) => text(m.startTime) && m.startTime === m.endTime,
  },
];
const ORGANIZER_RULE = {
  field: "organizerOther",
  message: "Précise pour qui est la mission.",
  wrong: (m: Record<string, unknown>) => m.organizer === "AUTRE" && m.organizerOther === null,
};

/** Adds the rules, said together with the errors of the fields and not after them. */
const withRules = <T extends z.ZodObject>(schema: T, rules: typeof HOURS_RULES): T =>
  rules.reduce(
    (all, { field, message, wrong }) =>
      all.refine((m) => !wrong(m), { path: [field], error: message, when: () => true }),
    schema,
  );

/** The text of « Autre » is dropped with another choice. */
const cleanOther = <
  M extends { organizer: MissionOrganizer | null; organizerOther: string | null },
>(
  m: M,
): M => (m.organizer === "AUTRE" ? m : { ...m, organizerOther: null });

const MISSION_RULES = [...HOURS_RULES, ORGANIZER_RULE];

/** The day of the form, read while it is typed. */
export const missionDaySchema = missionDay;

export const missionSchema = withRules(missionFields, MISSION_RULES).transform(cleanOther);

const personIds = z.array(id).max(PEOPLE_MAX, `${String(PEOPLE_MAX)} personnes au maximum.`);

export const createMissionSchema = withRules(
  missionFields.extend({ personIds }),
  MISSION_RULES,
).transform(cleanOther);

/**
 * An old mission may not say its hours, or whose it is: leaving both hours, or
 * the choice, empty is allowed here, and `updateMission` refuses it to a
 * mission that says them already.
 */
export const updateMissionSchema = withRules(
  missionFields.extend({
    missionId: id,
    /** The mission as the page showed it: changed since then, nothing is written. */
    seen: z.object({
      type: z.enum(MissionType),
      name: z.string(),
      date: z.date(),
      startTime: z.string().nullable(),
      endTime: z.string().nullable(),
      organizer: z.enum(MissionOrganizer).nullable(),
      organizerOther: z.string().nullable(),
      place: z.string().nullable(),
    }),
    startTime: time,
    endTime: time,
    organizer: z.preprocess((v) => (v === "" || v === undefined ? null : v), organizer.nullable()),
  }),
  MISSION_RULES,
).transform(cleanOther);

export const cancelMissionSchema = z.object({
  missionId: id,
  reason: requiredLine(MISSION_REASON_MAX, "Le motif est obligatoire."),
});

export const registerSchema = z.object({
  missionId: id,
  personIds: personIds.min(1, "Choisis au moins une personne."),
});

export const attendanceSchema = z.object({
  missionId: id,
  lines: z
    .array(
      withRules(
        z.object({
          attendanceId: id,
          /** State, role and own hours loaded: a line changed since then refuses the save. */
          from: z.enum(MissionAttendanceState),
          fromRole: z.enum(MissionRole),
          fromRoleReferenceId: id.nullable(),
          fromStartTime: z.string().max(5).nullable(),
          fromEndTime: z.string().max(5).nullable(),
          fromMinutes: z.number().int().nullable(),
          state: z.enum(MissionAttendanceState),
          role: z.enum(MissionRole),
          roleReferenceId: id.nullable(),
          /** Her own hours; none = the mission's, or the length noted before. */
          startTime: time,
          endTime: time,
          /** The length noted before goes: the time of the mission counts for her. */
          asMission: z.boolean().optional(),
        }),
        HOURS_RULES,
      ),
    )
    .max(200, "200 lignes au maximum."),
});

export const removeSchema = z.object({ missionId: id, attendanceId: id });
