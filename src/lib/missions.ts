import { z } from "zod";
import {
  MissionAttendanceState,
  MissionRole,
  MissionType,
  type PersonStatus,
} from "@/generated/prisma/enums";
import { formatDayWithWeekday } from "@/lib/dates";

/**
 * Rules and inputs of the missions (/benevoles/missions). Pure and
 * client-safe. Days are `Date`s at 00:00 UTC (the shape of `@db.Date`), and
 * `today` is the Paris day (`toParisDay()`), always passed in.
 */

export const MISSION_NAME_MAX = 120;
export const MISSION_PLACE_MAX = 120;
export const MISSION_REASON_MAX = 500;
/** Seven days, like the CHECK of the database. */
export const MISSION_DURATION_MAX = 10_080;

/** Refusals of a save that only fresh values can solve: the page offers to reload. */
export const RELOAD_REFUSALS = {
  STALE_LIST: "La liste a changé. Recharge la page.",
  CANNOT_BE_PRESENT: "Une personne de la liste ne peut pas être notée présente à cette date.",
  CANCELLED: "Cette mission est annulée.",
} as const;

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
// Durations
// ---------------------------------------------------------------------------

const validMinutes = (n: number) => Number.isInteger(n) && n >= 1 && n <= MISSION_DURATION_MAX;

/**
 * Minutes of a duration typed by hand, or null when it is not one or is
 * outside 1 minute to 7 days. A number alone is in hours.
 *
 * @example parseDuration("8") // 480, like "8 h"; "8,5" → 510, "1h30" → 90, "45 min" → 45
 */
export function parseDuration(raw: string): number | null {
  const text = raw.trim().toLowerCase();
  let minutes: number | null = null;
  const only = /^(\d{1,5})\s*min$/.exec(text);
  const hours = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*h?$/.exec(text);
  const both = /^(\d{1,3})\s*h\s*([0-5]\d)(?:\s*min)?$/.exec(text);
  if (only) minutes = Number(only[1]);
  else if (hours) minutes = Math.round(Number(`${hours[1] ?? "0"}.${hours[2] ?? "0"}`) * 60);
  else if (both) minutes = Number(both[1]) * 60 + Number(both[2]);
  return minutes !== null && validMinutes(minutes) ? minutes : null;
}

/** « 8 h », « 1 h 30 », « 45 min ». `parseDuration` reads it back. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} h` : `${String(h)} h ${String(m).padStart(2, "0")}`;
}

/** « Samedi 24 octobre 2026 à 09:00 », or the day alone when the start time is unknown. */
export function formatMissionStart(m: { date: Date; startTime: string | null }): string {
  const day = formatDayWithWeekday(m.date);
  return m.startTime ? `${day} à ${m.startTime}` : day;
}

// ---------------------------------------------------------------------------
// Inputs of the actions
// ---------------------------------------------------------------------------

const DURATION_MESSAGE = "Durée invalide. Exemple : 8 h ou 1 h 30.";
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

const startTime = z
  .string()
  .nullish()
  .transform((v) => (v ?? "").trim() || null)
  .pipe(
    z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide. Exemple : 08:30.")
      .nullable(),
  );

const duration = z.string().transform((raw, ctx) => {
  const minutes = parseDuration(raw);
  if (minutes === null) {
    ctx.addIssue({ code: "custom", message: DURATION_MESSAGE });
    return z.NEVER;
  }
  return minutes;
});

/** Own hours: the text typed (« 1 h 30 », empty = none), or the minutes loaded, sent back as they are. */
const ownMinutes = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v, ctx) => {
    if (v === null || v === undefined) return null;
    if (typeof v === "string" && v.trim() === "") return null;
    const minutes = typeof v === "string" ? parseDuration(v) : v;
    if (minutes === null || !validMinutes(minutes)) {
      ctx.addIssue({ code: "custom", message: DURATION_MESSAGE });
      return z.NEVER;
    }
    return minutes;
  });

/** `date` is `AAAA-MM-JJ` and `durationMinutes` the text typed (« 8 h »): both come out parsed. */
export const missionSchema = z.object({
  type: z.enum(MissionType, { error: "Choisis un type de mission." }),
  name: requiredLine(MISSION_NAME_MAX, "Le nom est obligatoire."),
  date: missionDay,
  startTime,
  durationMinutes: duration,
  place: optionalLine(MISSION_PLACE_MAX),
});

const personIds = z.array(id).max(PEOPLE_MAX, `${String(PEOPLE_MAX)} personnes au maximum.`);

export const createMissionSchema = missionSchema.extend({ personIds });

export const updateMissionSchema = missionSchema.extend({ missionId: id });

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
      z.object({
        attendanceId: id,
        /** State, role and own hours loaded: a line changed since then refuses the save. */
        from: z.enum(MissionAttendanceState),
        fromRole: z.enum(MissionRole),
        fromMinutes: z.number().int().nullable(),
        state: z.enum(MissionAttendanceState),
        role: z.enum(MissionRole),
        minutes: ownMinutes,
      }),
    )
    .max(200, "200 lignes au maximum."),
});

export const removeSchema = z.object({ missionId: id, attendanceId: id });
