import { Prisma } from "@/generated/prisma/client";
import type {
  MissionAttendanceState,
  MissionOrganizer,
  MissionRole,
  MissionType,
  PersonStatus,
} from "@/generated/prisma/enums";
import { TIME_ZONE, toParisDay } from "@/lib/dates";
import { periodMonths, type ArrivalPeriod } from "../dashboard/aggregates";
import type { DbOrTx } from "../db";
import { preciseRole, roleReferenceSelect } from "../missionRoles";
import { authorize } from "../policy/can";
import { loadPersonFacts, newVolunteerMonths } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";

/**
 * Who did what: the only reads behind every mission figure (Chiffres, person
 * page, follow-up of the volunteers). Nothing is written here.
 *
 * - A **done line** is somebody `PRESENT`, not taken off the list, at a mission
 *   not cancelled, today at the latest (`doneSql`).
 * - Days are `Date`s at 00:00 UTC, `today` is the Paris day, and a mission
 *   counts on the day it starts. Ranges are half-open: `to` does not count.
 * - A mission counts once for the unit and once for each person present; the
 *   minutes add up over people, and are rounded only on screen.
 * - The volume counts everybody who was there, people since paused, gone or
 *   archived included. A purge takes a person's lines away.
 */

/** [from, to) */
export interface DayRange {
  from: Date;
  to: Date;
}

export type TypeCounts = Record<MissionType, number>;

export interface Tally {
  byType: TypeCounts;
  minutesByType: TypeCounts;
  missions: number;
  minutes: number;
}

export interface MonthTally extends Tally {
  /** « 2026-11 ». */
  month: string;
  /** « nov. 2026 ». */
  label: string;
  current: boolean;
}

/** One person present at one mission. */
export interface DoneLine {
  missionId: string;
  personId: string;
  type: MissionType;
  date: Date;
  /** Her own commitment time, otherwise the one of the mission. */
  minutes: number;
  role: MissionRole;
}

// ---------------------------------------------------------------------------
// Pure
// ---------------------------------------------------------------------------

const nextDay = (day: Date) => new Date(day.getTime() + 86_400_000);
const earliest = (a: Date, b: Date) => (a < b ? a : b);
const latest = (a: Date, b: Date) => (a > b ? a : b);

/** The days of a period, today included and nothing after. */
export function periodRange(period: ArrivalPeriod, today: Date): DayRange {
  const months = periodMonths(period, today);
  const tomorrow = nextDay(today);
  return {
    from: months[0]?.start ?? today,
    to: earliest(months.at(-1)?.end ?? tomorrow, tomorrow),
  };
}

const monthLabel = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TIME_ZONE,
  month: "short",
  year: "numeric",
});

/** The months of a range, oldest first; the first and the last are clipped to it. */
export function rangeMonths(
  range: DayRange,
  today: Date,
): { month: string; label: string; range: DayRange; current: boolean }[] {
  const months = [];
  let start = new Date(Date.UTC(range.from.getUTCFullYear(), range.from.getUTCMonth(), 1));
  while (start < range.to) {
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const clipped = { from: latest(start, range.from), to: earliest(end, range.to) };
    if (clipped.from < clipped.to) {
      months.push({
        month: start.toISOString().slice(0, 7),
        label: monthLabel.format(start),
        range: clipped,
        current: today >= start && today < end,
      });
    }
    start = end;
  }
  return months;
}

const noCounts = (): TypeCounts => ({ POSTE: 0, RESEAU: 0, URGENCE: 0, AUTRE: 0 });

/** Distinct missions, and the minutes of everybody. */
export function tallyLines(lines: readonly DoneLine[]): Tally {
  const byType = noCounts();
  const minutesByType = noCounts();
  const seen = new Set<string>();
  let minutes = 0;
  for (const line of lines) {
    minutes += line.minutes;
    minutesByType[line.type] += line.minutes;
    if (seen.has(line.missionId)) continue;
    seen.add(line.missionId);
    byType[line.type] += 1;
  }
  return { byType, minutesByType, missions: seen.size, minutes };
}

/** One tally per month of the range, empty months included. Lines outside it are ignored. */
export function tallyByMonth(
  lines: readonly DoneLine[],
  range: DayRange,
  today: Date,
): MonthTally[] {
  return rangeMonths(range, today).map(({ month, label, range: { from, to }, current }) => ({
    month,
    label,
    current,
    ...tallyLines(lines.filter((l) => l.date >= from && l.date < to)),
  }));
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

/** The one definition of a done line, on `mission_attendances ma` and `missions m`. */
const doneSql = (today: Date) => Prisma.sql`(
  ma.state = 'PRESENT'::"MissionAttendanceState"
  AND ma.removed_at IS NULL
  AND m.cancelled_at IS NULL
  AND m.date < ${nextDay(today)}::date)`;

/** Condition on `persons p`: no done line since this day (included), up to today. */
export function noMissionSql(since: Date, today: Date): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM mission_attendances ma JOIN missions m ON m.id = ma.mission_id
    WHERE ma.person_id = p.id AND ${doneSql(today)} AND m.date >= ${since}::date)`;
}

/** Scalar on `persons p`: the day of the last done line, or NULL. */
export function lastMissionSql(today: Date): Prisma.Sql {
  return Prisma.sql`(
    SELECT max(m.date) FROM mission_attendances ma JOIN missions m ON m.id = ma.mission_id
    WHERE ma.person_id = p.id AND ${doneSql(today)})`;
}

/** The done lines of a range, for the people `p` of this condition. */
function readDoneLines(
  db: DbOrTx,
  range: DayRange,
  today: Date,
  where: Prisma.Sql,
): Promise<DoneLine[]> {
  return db.$queryRaw<DoneLine[]>`
    SELECT m.id AS "missionId", p.id AS "personId", m.type::text AS type, m.date,
      COALESCE(ma.minutes, m.duration_minutes) AS minutes, ma.role::text AS role
    FROM mission_attendances ma
    JOIN missions m ON m.id = ma.mission_id
    JOIN persons p ON p.id = ma.person_id
    WHERE ${doneSql(today)}
      AND m.date >= ${range.from}::date AND m.date < ${range.to}::date
      AND ${where}
    ORDER BY m.date, m.id, p.id`;
}

/** The people the actor may see in a list. */
async function visiblePeople(db: DbOrTx, actor: Actor, today: Date): Promise<Prisma.Sql> {
  return visibleSql(actor, "person.directory.read", {
    day: today,
    newVolunteerMonths: await newVolunteerMonths(db),
  });
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

/** One line of a person's list of missions, whatever its state. */
export interface PersonMission {
  missionId: string;
  type: MissionType;
  name: string;
  date: Date;
  startTime: string | null;
  place: string | null;
  organizer: MissionOrganizer | null;
  organizerOther: string | null;
  state: MissionAttendanceState;
  role: MissionRole;
  /** The precise role noted, as it reads: « PSE », « CI ». */
  preciseRole: string | null;
  /** Her own commitment time, otherwise the one of the mission. */
  minutes: number;
}

export interface PersonActivity {
  /** The last 12 months, as in Chiffres (`periodRange("12mois")`). */
  range: DayRange;
  year: Tally;
  months: MonthTally[];
  /** The last mission done, however old. */
  last: { missionId: string; name: string; date: Date } | null;
  /** Latest first, upcoming ones included, without the cancelled ones. */
  missions: PersonMission[];
  /** There are older missions than the ones listed. */
  more: boolean;
}

/** What one person did, or null when she does not exist. */
export async function personActivity(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  q: { limit?: number } = {},
  today: Date = toParisDay(),
): Promise<PersonActivity | null> {
  authorize(actor, "mission.manage");
  const person = await loadPersonFacts(db, personId, today);
  if (!person) return null;
  authorize(actor, "person.directory.read", { person });

  const limit = q.limit ?? 20;
  const range = periodRange("12mois", today);
  const [lines, last, found] = await Promise.all([
    readDoneLines(db, range, today, Prisma.sql`p.id = ${personId}`),
    db.$queryRaw<{ missionId: string; name: string; date: Date }[]>`
      SELECT m.id AS "missionId", m.name, m.date
      FROM mission_attendances ma JOIN missions m ON m.id = ma.mission_id
      WHERE ma.person_id = ${personId} AND ${doneSql(today)}
      ORDER BY m.date DESC, m.start_time DESC NULLS LAST, m.id
      LIMIT 1`,
    db.missionAttendance.findMany({
      where: { personId, removedAt: null, mission: { cancelledAt: null } },
      orderBy: [
        { mission: { date: "desc" } },
        { mission: { startTime: { sort: "desc", nulls: "last" } } },
        { missionId: "asc" },
      ],
      take: limit + 1,
      select: {
        state: true,
        role: true,
        roleReference: { select: roleReferenceSelect },
        minutes: true,
        mission: {
          select: {
            id: true,
            type: true,
            name: true,
            date: true,
            startTime: true,
            place: true,
            organizer: true,
            organizerOther: true,
            durationMinutes: true,
          },
        },
      },
    }),
  ]);
  return {
    range,
    year: tallyLines(lines),
    months: tallyByMonth(lines, range, today),
    last: last[0] ?? null,
    missions: found.slice(0, limit).map(({ state, role, roleReference, minutes, mission }) => ({
      missionId: mission.id,
      type: mission.type,
      name: mission.name,
      date: mission.date,
      startTime: mission.startTime,
      place: mission.place,
      organizer: mission.organizer,
      organizerOther: mission.organizerOther,
      state,
      role,
      preciseRole: roleReference && preciseRole(roleReference).label,
      minutes: minutes ?? mission.durationMinutes,
    })),
    more: found.length > limit,
  };
}

/**
 * The last mission and the last 12 months of these people (a page of a list).
 * Somebody who never did a mission is not in the map.
 */
export async function missionSummaries(
  db: DbOrTx,
  actor: Actor,
  personIds: readonly string[],
  today: Date = toParisDay(),
): Promise<Map<string, { last: Date; year: Tally }>> {
  authorize(actor, "mission.manage");
  const where = Prisma.sql`(${await visiblePeople(db, actor, today)}
    AND p.id = ANY(${[...personIds]}::text[]))`;
  const [people, lines] = await Promise.all([
    db.$queryRaw<{ id: string; last: Date | null }[]>`
      SELECT p.id, ${lastMissionSql(today)} AS last FROM persons p WHERE ${where}`,
    readDoneLines(db, periodRange("12mois", today), today, where),
  ]);
  const linesOf = Map.groupBy(lines, (l) => l.personId);
  return new Map(
    people.flatMap(({ id, last }) =>
      last ? [[id, { last, year: tallyLines(linesOf.get(id) ?? []) }] as const] : [],
    ),
  );
}

export interface IdlePerson {
  id: string;
  ref: string;
  name: string;
  status: PersonStatus;
  entryDate: Date | null;
  /** Day of her last mission; null = never. */
  last: Date | null;
}

/**
 * People without any mission since a day, among those already there on that
 * day: never first, then the oldest last mission. Active people by default,
 * archived ones never.
 */
export async function peopleWithoutMission(
  db: DbOrTx,
  actor: Actor,
  q: { since: Date; statuses?: readonly PersonStatus[] },
  today: Date = toParisDay(),
): Promise<IdlePerson[]> {
  authorize(actor, "mission.manage");
  const statuses = [...(q.statuses ?? ["ACTIVE"])];
  return db.$queryRaw<IdlePerson[]>`
    SELECT p.id, p.ref, p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS name,
      p.status::text AS status, p.entry_date AS "entryDate", ${lastMissionSql(today)} AS last
    FROM persons p
    WHERE ${await visiblePeople(db, actor, today)}
      AND p.archived_at IS NULL
      AND p.status::text = ANY(${statuses}::text[])
      AND (p.entry_date IS NULL OR p.entry_date <= ${q.since}::date)
      AND ${noMissionSql(q.since, today)}
    ORDER BY last ASC NULLS FIRST, binivol_normalize(COALESCE(p.usage_name, p.last_name)),
      binivol_normalize(p.first_name), p.id`;
}

/** Every done line of a range, by day: the volume of the unit. Nothing after today. */
export async function doneLines(
  db: DbOrTx,
  actor: Actor,
  q: { range: DayRange; type?: MissionType | null },
  today: Date = toParisDay(),
): Promise<DoneLine[]> {
  authorize(actor, "mission.manage");
  const type = q.type ? Prisma.sql`m.type = ${q.type}::"MissionType"` : Prisma.sql`TRUE`;
  const visible = await visiblePeople(db, actor, today);
  return readDoneLines(db, q.range, today, Prisma.sql`(${visible} AND ${type})`);
}

/**
 * The Paris day the first mission was entered, or null: before it, « sans
 * mission » says nothing about people.
 */
export async function countingSince(db: DbOrTx, actor: Actor): Promise<Date | null> {
  authorize(actor, "mission.manage");
  const { _min } = await db.mission.aggregate({ _min: { createdAt: true } });
  return _min.createdAt && toParisDay(_min.createdAt);
}
