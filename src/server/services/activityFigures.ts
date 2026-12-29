import { Prisma } from "@/generated/prisma/client";
import { MissionType, type PersonStatus } from "@/generated/prisma/enums";
import { formatDate, toParisDay } from "@/lib/dates";
import { formatDuration } from "@/lib/missions";
import type { ArrivalPeriod } from "../dashboard/aggregates";
import type { DbOrTx } from "../db";
import { authorize } from "../policy/can";
import { newVolunteerMonths } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { addMonthsUtc } from "../reference";
import {
  countingSince,
  doneLines,
  peopleWithoutMission,
  periodRange,
  tallyByMonth,
  tallyLines,
  type DayRange,
  type DoneLine,
  type MonthTally,
  type Tally,
  type TypeCounts,
} from "./missionActivity";
import { listMissions } from "./missions";

/**
 * « Activité », the second tab of Chiffres: what the unit did, and the list
 * behind each figure. Read only. A figure and its list are built from the same
 * function, so they cannot disagree; what counts is defined in `missionActivity`.
 */

export type ActivitySort = "missions" | "heures" | "moins";

export interface ActivityQuery {
  periode: ArrivalPeriod;
  type: MissionType | null;
  tri: ActivitySort;
}

export interface PersonRow {
  ref: string;
  name: string;
  status: PersonStatus;
  archived: boolean;
  tally: Tally;
  /** Her last mission in the period. */
  last: Date;
}

export interface ActivityFigures {
  /** The day the first mission was entered; null: none yet. */
  since: Date | null;
  /** Missions done, always the four types. */
  cards: TypeCounts;
  /** Missions and hours of the type chosen. */
  selected: Tally;
  months: MonthTally[];
  people: PersonRow[];
  /** Active people without any mission for 6 months; null: too early to tell. */
  idle: number | null;
  /** The first day `idle` means something. */
  idleFrom: Date | null;
  /** Missions which do not count yet, whatever the period. */
  toConfirm: number;
  /** Active people by number of missions, in the order of `ACTIVITY_BANDS`. */
  spread: { label: string; count: number }[];
  /** Missions per active person. */
  average: number | null;
  /** Share (0 to 1) of the lines held by the three most present; null under 4 people. */
  topShare: number | null;
  perMission: number | null;
  absences: number;
  trainees: number;
}

export type ActivityView = "missions" | "personnes" | "sans-mission" | "absences" | "stagiaires";

export interface ActivityListQuery extends ActivityQuery {
  voir: ActivityView;
  /** « 2026-11 ». */
  mois: string | null;
  /** Readable number (P-00001). */
  personne: string | null;
  /** `param` of a band. */
  tranche: string | null;
}

export interface ActivityMission {
  id: string;
  type: MissionType;
  name: string;
  date: Date;
  /** People present; people absent in the list of absences. */
  people: number;
  /** Of everybody listed; 0 in the list of absences. */
  minutes: number;
}

export interface ActivityPerson {
  ref: string;
  name: string;
  status: PersonStatus;
  archived: boolean;
  detail: string;
  /** « 5 postes, 1 réseau »; null for another list, or once a type is chosen. */
  types: string | null;
}

export type ActivityList =
  | {
      kind: "missions";
      rows: ActivityMission[];
      /** Name of the person of `personne`, when she did something in the period. */
      person: string | null;
    }
  | {
      kind: "people";
      rows: ActivityPerson[];
      /** « Sans mission » asked before it means anything: empty for that reason. */
      early: boolean;
    };

/** How many missions an active person did: `?tranche=`, label, and both ends included. */
export const ACTIVITY_BANDS = [
  { param: "aucune", label: "Aucune", min: 0, max: 0 },
  { param: "1-5", label: "1 à 5", min: 1, max: 5 },
  { param: "6-15", label: "6 à 15", min: 6, max: 15 },
  { param: "16", label: "16 et plus", min: 16, max: Infinity },
] as const;

const IDLE_MONTHS = 6;
/** Under this number of people, a share would point at somebody. */
const SHARE_MIN_PEOPLE = 4;
const TOP = 3;

// ---------------------------------------------------------------------------
// Reads shared by a figure and its list
// ---------------------------------------------------------------------------

interface Member {
  id: string;
  ref: string;
  name: string;
  status: PersonStatus;
  archived: boolean;
}

const visiblePeople = async (db: DbOrTx, actor: Actor, today: Date) =>
  visibleSql(actor, "person.directory.read", {
    day: today,
    newVolunteerMonths: await newVolunteerMonths(db),
  });

const isActive = (p: Member) => p.status === "ACTIVE" && !p.archived;

/** The active people, and everybody of these lines, by name. */
async function readMembers(
  db: DbOrTx,
  actor: Actor,
  lines: readonly DoneLine[],
  today: Date,
): Promise<Member[]> {
  const ids = [...new Set(lines.map((l) => l.personId))];
  return db.$queryRaw<Member[]>`
    SELECT p.id, p.ref, p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS name,
      p.status::text AS status, p.archived_at IS NOT NULL AS archived
    FROM persons p
    WHERE ${await visiblePeople(db, actor, today)}
      AND ((p.status = 'ACTIVE'::"PersonStatus" AND p.archived_at IS NULL)
        OR p.id = ANY(${ids}::text[]))
    ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)),
      binivol_normalize(p.first_name), p.id`;
}

const SORTS: Record<ActivitySort, (a: PersonRow, b: PersonRow) => number> = {
  missions: (a, b) => b.tally.missions - a.tally.missions || b.tally.minutes - a.tally.minutes,
  heures: (a, b) => b.tally.minutes - a.tally.minutes || b.tally.missions - a.tally.missions,
  moins: (a, b) => a.last.getTime() - b.last.getTime() || a.tally.missions - b.tally.missions,
};

/** Everybody with a done line. `members` come by name, which settles the ties. */
function ranking(
  members: readonly Member[],
  lines: readonly DoneLine[],
  tri: ActivitySort,
): PersonRow[] {
  const linesOf = Map.groupBy(lines, (l) => l.personId);
  return members
    .flatMap(({ id, ref, name, status, archived }) => {
      const hers = linesOf.get(id);
      // The lines come by day: the last one is the latest.
      const last = hers?.at(-1)?.date;
      return hers && last ? [{ ref, name, status, archived, tally: tallyLines(hers), last }] : [];
    })
    .sort(SORTS[tri]);
}

/** The active people of a band, by name. */
function band(
  members: readonly Member[],
  people: readonly PersonRow[],
  { min, max }: { min: number; max: number },
): { member: Member; row: PersonRow | undefined }[] {
  const rowOf = new Map(people.map((p) => [p.ref, p]));
  return members.filter(isActive).flatMap((member) => {
    const row = rowOf.get(member.ref);
    const count = row?.tally.missions ?? 0;
    return count >= min && count <= max ? [{ member, row }] : [];
  });
}

/** Absences by mission, latest first: how many, never who. */
async function readAbsences(
  db: DbOrTx,
  actor: Actor,
  range: DayRange,
  type: MissionType | null,
  today: Date,
): Promise<ActivityMission[]> {
  return db.$queryRaw<ActivityMission[]>`
    SELECT m.id, m.type::text AS type, m.name, m.date, count(*)::int AS people, 0 AS minutes
    FROM mission_attendances ma
    JOIN missions m ON m.id = ma.mission_id
    JOIN persons p ON p.id = ma.person_id
    WHERE ma.state = 'ABSENT'::"MissionAttendanceState"
      AND ma.removed_at IS NULL
      AND m.cancelled_at IS NULL
      AND m.date >= ${range.from}::date AND m.date < ${range.to}::date
      AND ${type ? Prisma.sql`m.type = ${type}::"MissionType"` : Prisma.sql`TRUE`}
      AND ${await visiblePeople(db, actor, today)}
    GROUP BY m.id
    ORDER BY m.date DESC, m.id`;
}

const isTraineeOnPoste = (l: DoneLine) => l.role === "TRAINEE" && l.type === "POSTE";

/** Active people without a mission for 6 months; null before the count means something. */
async function readIdle(db: DbOrTx, actor: Actor, today: Date) {
  const since = await countingSince(db, actor);
  const from = since && addMonthsUtc(since, IDLE_MONTHS);
  const people =
    from && today >= from
      ? await peopleWithoutMission(db, actor, { since: addMonthsUtc(today, -IDLE_MONTHS) }, today)
      : null;
  return { since, from, people };
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

/** Every figure of the page, for a period, a type and an order. */
export async function activityFigures(
  db: DbOrTx,
  actor: Actor,
  q: ActivityQuery,
  today: Date = toParisDay(),
): Promise<ActivityFigures> {
  authorize(actor, "mission.manage");
  const range = periodRange(q.periode, today);
  const [all, idle, absences, { toConfirm }] = await Promise.all([
    doneLines(db, actor, { range }, today),
    readIdle(db, actor, today),
    readAbsences(db, actor, range, q.type, today),
    listMissions(db, actor, { type: q.type, pastLimit: 0 }, today),
  ]);
  const lines = q.type ? all.filter((l) => l.type === q.type) : all;
  const members = await readMembers(db, actor, lines, today);
  const people = ranking(members, lines, q.tri);
  const selected = tallyLines(lines);
  const active = members.filter(isActive);
  const activeRefs = new Set(active.map((p) => p.ref));
  const sumOf = (rows: readonly PersonRow[]) => rows.reduce((s, p) => s + p.tally.missions, 0);
  const top = [...people].sort(SORTS.missions).slice(0, TOP);
  return {
    since: idle.since,
    cards: tallyLines(all).byType,
    selected,
    months: tallyByMonth(lines, range, today),
    people,
    idle: idle.people?.length ?? null,
    idleFrom: idle.from,
    toConfirm: toConfirm.length,
    spread: ACTIVITY_BANDS.map((b) => ({
      label: b.label,
      count: band(members, people, b).length,
    })),
    average:
      active.length > 0 ? sumOf(people.filter((p) => activeRefs.has(p.ref))) / active.length : null,
    topShare: people.length >= SHARE_MIN_PEOPLE ? sumOf(top) / lines.length : null,
    perMission: selected.missions > 0 ? lines.length / selected.missions : null,
    absences: absences.reduce((s, m) => s + m.people, 0),
    trainees: all.filter(isTraineeOnPoste).length,
  };
}

const countMissions = (n: number) => `${String(n)} mission${n > 1 ? "s" : ""}`;

const TYPE_WORDS: Record<MissionType, [string, string]> = {
  POSTE: ["poste", "postes"],
  RESEAU: ["réseau", "réseaux"],
  URGENCE: ["urgence", "urgences"],
  AUTRE: ["autre", "autres"],
};

/** « 5 postes, 1 réseau, 1 autre »: the types somebody did, without the zeros. */
export function typeCountsText(counts: TypeCounts): string {
  return Object.values(MissionType)
    .filter((type) => counts[type] > 0)
    .map((type) => `${String(counts[type])} ${TYPE_WORDS[type][counts[type] > 1 ? 1 : 0]}`)
    .join(", ");
}

const personItem = (
  { ref, name, status, archived }: Pick<Member, "ref" | "name" | "status" | "archived">,
  detail: string,
  types: string | null = null,
): ActivityPerson => ({ ref, name, status, archived, detail, types });

const activityDetail = (row: PersonRow | undefined) =>
  row
    ? `${countMissions(row.tally.missions)}, ${formatDuration(row.tally.minutes)}, dernière le ${formatDate(row.last)}`
    : "Aucune mission sur la période";

/** The missions of these lines, latest first. */
async function missionsOf(db: DbOrTx, lines: readonly DoneLine[]): Promise<ActivityMission[]> {
  const linesOf = Map.groupBy(lines, (l) => l.missionId);
  const missions = await db.mission.findMany({
    where: { id: { in: [...linesOf.keys()] } },
    orderBy: [{ date: "desc" }, { startTime: { sort: "desc", nulls: "last" } }, { id: "asc" }],
    select: { id: true, type: true, name: true, date: true },
  });
  return missions.map((m) => {
    const own = linesOf.get(m.id) ?? [];
    return { ...m, people: own.length, minutes: own.reduce((s, l) => s + l.minutes, 0) };
  });
}

/** The list a figure opens. An unknown month, person or band gives an empty one. */
export async function activityList(
  db: DbOrTx,
  actor: Actor,
  q: ActivityListQuery,
  today: Date = toParisDay(),
): Promise<ActivityList> {
  authorize(actor, "mission.manage");
  const range = periodRange(q.periode, today);
  switch (q.voir) {
    case "sans-mission": {
      const { people } = await readIdle(db, actor, today);
      return {
        kind: "people",
        early: people === null,
        rows: (people ?? []).map((p) =>
          personItem(
            { ...p, archived: false },
            p.last ? `Dernière mission le ${formatDate(p.last)}` : "Aucune mission notée",
          ),
        ),
      };
    }
    case "absences":
      return {
        kind: "missions",
        rows: await readAbsences(db, actor, range, q.type, today),
        person: null,
      };
    case "stagiaires": {
      const all = await doneLines(db, actor, { range, type: "POSTE" }, today);
      const lines = all.filter(isTraineeOnPoste).reverse();
      const [members, missions] = await Promise.all([
        readMembers(db, actor, lines, today),
        missionsOf(db, lines),
      ]);
      const memberOf = new Map(members.map((p) => [p.id, p]));
      const nameOf = new Map(missions.map((m) => [m.id, m.name]));
      return {
        kind: "people",
        early: false,
        // One row per line, as in the figure: a trainee at two postes is there twice.
        rows: lines.flatMap((l) => {
          const member = memberOf.get(l.personId);
          const detail = `${nameOf.get(l.missionId) ?? ""}, le ${formatDate(l.date)}`;
          return member ? [personItem(member, detail)] : [];
        }),
      };
    }
    case "missions":
    case "personnes": {
      const lines = await doneLines(db, actor, { range, type: q.type }, today);
      const members = await readMembers(db, actor, lines, today);
      if (q.voir === "missions") {
        const person = members.find((p) => p.ref === q.personne);
        const wanted = lines.filter(
          (l) =>
            (q.mois === null || l.date.toISOString().startsWith(`${q.mois}-`)) &&
            (q.personne === null || l.personId === person?.id),
        );
        return {
          kind: "missions",
          rows: await missionsOf(db, wanted),
          person: person?.name ?? null,
        };
      }
      const people = ranking(members, lines, q.tri);
      const item = (person: Member | PersonRow, row: PersonRow | undefined) =>
        personItem(
          person,
          activityDetail(row),
          row && q.type === null ? typeCountsText(row.tally.byType) : null,
        );
      if (q.tranche === null) {
        return { kind: "people", early: false, rows: people.map((p) => item(p, p)) };
      }
      const wanted = ACTIVITY_BANDS.find((b) => b.param === q.tranche);
      return {
        kind: "people",
        early: false,
        rows: wanted
          ? band(members, people, wanted).map(({ member, row }) => item(member, row))
          : [],
      };
    }
  }
}
