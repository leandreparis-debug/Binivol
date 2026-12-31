import { Prisma } from "@/generated/prisma/client";
import type {
  MissionAttendanceState,
  MissionOrganizer,
  MissionRole,
  MissionType,
  PersonStatus,
} from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import {
  canBePresent,
  canJoinMission,
  defaultAttendanceState,
  engagementMinutes,
  missionStatus,
  RELOAD_REFUSALS,
  roleNotHeld,
  type MissionStatus,
} from "@/lib/missions";
import { withAudit, type Actor as AuditActor, type AuditRecorder } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import {
  defaultRolesOn,
  preciseRole,
  preciseRolesOn,
  roleReferenceSelect,
  type PreciseRole,
} from "../missionRoles";
import { loadPersonFactsMany, newVolunteerMonths } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { openTraineeIds } from "./trainees";

/**
 * Missions and attendance (/benevoles/missions). The rules are pure, in
 * `src/lib/missions.ts`. Every write on an existing mission first locks its
 * row, so two responsibles never write over each other. Nothing is deleted: a
 * mission is cancelled, a person is taken off the list (`removedAt`).
 *
 * Audit: what concerns a person is written under her line (entity
 * `MissionAttendance`), never under the mission, so that the GDPR purge finds it.
 */

const auditActor = (actor: Actor): AuditActor => ({ userId: actor.userId, label: actor.name });

export interface MissionInput {
  type: MissionType;
  name: string;
  date: Date;
  /** « HH:MM », Paris time. An end before the start is the next day. The commitment time comes from them. */
  startTime: string;
  endTime: string;
  organizer: MissionOrganizer;
  /** The text of « Autre ». */
  organizerOther: string | null;
  place: string | null;
}

/** A mission as it is: an old one may say neither its hours nor whose it is. */
export interface MissionFields extends Omit<MissionInput, "startTime" | "endTime" | "organizer"> {
  startTime: string | null;
  endTime: string | null;
  organizer: MissionOrganizer | null;
}

/** The counts ignore the removed lines, and are 0 for a cancelled mission. */
export interface MissionRow extends MissionFields {
  id: string;
  /** The commitment time: of the hours, or the length noted before without an end. */
  durationMinutes: number;
  status: MissionStatus;
  registered: number;
  present: number;
  absent: number;
  cancelReason: string | null;
}

export interface AttendanceLine {
  id: string;
  /** Readable number of the person (P-00001), for the link to her page. */
  ref: string;
  name: string;
  personStatus: PersonStatus;
  archived: boolean;
  state: MissionAttendanceState;
  role: MissionRole;
  /** The precise role of a volunteer, when one is noted. */
  precise: PreciseRole | null;
  /** Those she can have on the day of the mission, and the one noted. */
  roles: PreciseRole[];
  /** Own hours; null = those of the mission. */
  startTime: string | null;
  endTime: string | null;
  /** Own commitment time; without own hours, a length noted before. */
  minutes: number | null;
  /**
   * False for a candidate, or somebody gone before the mission: becoming « Présent » would be
   * refused. A line already PRESENT stays so, and its role and hours can still change.
   */
  canBePresent: boolean;
}

export interface MissionDetail extends MissionRow {
  /** Live lines, by last name (kept for a cancelled mission). */
  lines: AttendanceLine[];
}

export interface MissionCandidate {
  id: string;
  ref: string;
  firstName: string;
  /** Usage name when she has one. */
  lastName: string;
  status: PersonStatus;
  leftAt: Date | null;
}

export interface AttendanceChange {
  attendanceId: string;
  /** State, role and own hours loaded with the page (`AttendanceLine`). */
  from: MissionAttendanceState;
  fromRole: MissionRole;
  fromRoleReferenceId: string | null;
  fromStartTime: string | null;
  fromEndTime: string | null;
  fromMinutes: number | null;
  state: MissionAttendanceState;
  role: MissionRole;
  /** `PreciseRole.id`; ignored for a trainee. */
  roleReferenceId: string | null;
  /** Her own hours. Neither: those of the mission, or the length noted before. */
  startTime: string | null;
  endTime: string | null;
  /** True: the length noted before goes, the time of the mission counts for her. */
  asMission?: boolean | undefined;
}

export type MissionOutcome =
  | { status: "saved" }
  /** Somebody else changed it since the page was opened: nothing is written, here it is. */
  | {
      status: "changed";
      mission: MissionFields & { durationMinutes: number };
      by: string | null;
    };

const NO_HOURS = "Donne l'heure de début et l'heure de fin.";
const staleList = () => new DomainError("INVALID_DATA", RELOAD_REFUSALS.STALE_LIST);

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const missionSelect = {
  id: true,
  type: true,
  name: true,
  date: true,
  startTime: true,
  endTime: true,
  durationMinutes: true,
  organizer: true,
  organizerOther: true,
  place: true,
  cancelledAt: true,
  cancelReason: true,
} satisfies Prisma.MissionSelect;

type MissionRecord = Prisma.MissionGetPayload<{ select: typeof missionSelect }>;

function toRow(
  { cancelledAt, ...mission }: MissionRecord,
  countOf: (state: MissionAttendanceState) => number,
  today: Date,
): MissionRow {
  const count = (state: MissionAttendanceState) => (cancelledAt ? 0 : countOf(state));
  const counts = {
    registered: count("REGISTERED"),
    present: count("PRESENT"),
    absent: count("ABSENT"),
  };
  return {
    ...mission,
    ...counts,
    status: missionStatus({ date: mission.date, cancelledAt, ...counts }, today),
  };
}

const live = { removedAt: null };

/** Presences to confirm: not cancelled, today or past, somebody still « Inscrit ». */
const toConfirmOn = (today: Date): Prisma.MissionWhereInput => ({
  cancelledAt: null,
  date: { lte: today },
  attendances: { some: { ...live, state: "REGISTERED" } },
});

const reducedSelect = {
  id: true,
  type: true,
  name: true,
  date: true,
  createdById: true,
  _count: { select: { attendances: { where: { ...live, state: "REGISTERED" } } } },
} satisfies Prisma.MissionSelect;
const reduced = ({
  _count,
  ...mission
}: Prisma.MissionGetPayload<{ select: typeof reducedSelect }>) => ({
  ...mission,
  registered: _count.attendances,
});

/** « À confirmer », whole, with the people still « Inscrit » (« Aujourd'hui »). */
export async function missionsToConfirm(db: DbOrTx, actor: Actor, today: Date = toParisDay()) {
  authorize(actor, "mission.manage");
  const rows = await db.mission.findMany({ where: toConfirmOn(today), select: reducedSelect });
  return rows.map(reduced);
}

/** Missions of `today`, when nobody is on them yet, and after, up to `until`. */
export async function comingMissions(db: DbOrTx, actor: Actor, today: Date, until: Date) {
  authorize(actor, "mission.manage");
  const rows = await db.mission.findMany({
    where: {
      cancelledAt: null,
      date: { lte: until },
      OR: [{ date: { gt: today } }, { date: today, attendances: { none: live } }],
    },
    orderBy: [{ date: "asc" }, { startTime: { sort: "asc", nulls: "last" } }, { id: "asc" }],
    select: reducedSelect,
  });
  return rows.map(reduced);
}

/**
 * The three sections of the list. The conditions mirror `missionStatus()`; a
 * cancelled mission goes with the past or upcoming ones, by its date. Only the
 * past is limited: no mission to confirm is ever hidden.
 */
export async function listMissions(
  db: DbOrTx,
  actor: Actor,
  q: { type: MissionType | null; organizer?: MissionOrganizer | null; pastLimit: number },
  today: Date = toParisDay(),
): Promise<{
  toConfirm: MissionRow[];
  upcoming: MissionRow[];
  past: MissionRow[];
  morePast: boolean;
}> {
  authorize(actor, "mission.manage");
  const chosen: Prisma.MissionWhereInput = {
    ...(q.type && { type: q.type }),
    ...(q.organizer && { organizer: q.organizer }),
  };
  const toConfirmWhere = toConfirmOn(today);
  const upcomingWhere: Prisma.MissionWhereInput = {
    OR: [
      { date: { gt: today } },
      { date: today, cancelledAt: { not: null } },
      { date: today, attendances: { none: live } },
    ],
  };
  const latestFirst: Prisma.MissionOrderByWithRelationInput[] = [
    { date: "desc" },
    { startTime: { sort: "desc", nulls: "last" } },
    { id: "asc" },
  ];
  const [toConfirm, upcoming, latest] = await Promise.all([
    db.mission.findMany({
      where: { ...chosen, ...toConfirmWhere },
      orderBy: latestFirst,
      select: missionSelect,
    }),
    db.mission.findMany({
      where: { ...chosen, ...upcomingWhere },
      orderBy: [{ date: "asc" }, { startTime: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      select: missionSelect,
    }),
    db.mission.findMany({
      where: { ...chosen, NOT: [toConfirmWhere, upcomingWhere] },
      orderBy: latestFirst,
      take: q.pastLimit + 1,
      select: missionSelect,
    }),
  ]);
  const past = latest.slice(0, q.pastLimit);
  const groups = await db.missionAttendance.groupBy({
    by: ["missionId", "state"],
    where: { ...live, missionId: { in: [...toConfirm, ...upcoming, ...past].map((m) => m.id) } },
    _count: { _all: true },
  });
  const counts = new Map(groups.map((g) => [`${g.missionId}|${g.state}`, g._count._all]));
  const rows = (missions: MissionRecord[]) =>
    missions.map((m) => toRow(m, (state) => counts.get(`${m.id}|${state}`) ?? 0, today));
  return {
    toConfirm: rows(toConfirm),
    upcoming: rows(upcoming),
    past: rows(past),
    morePast: latest.length > past.length,
  };
}

/** One mission and the people on its list, or null when it does not exist. */
export async function missionDetail(
  db: DbOrTx,
  actor: Actor,
  missionId: string,
  today: Date = toParisDay(),
): Promise<MissionDetail | null> {
  authorize(actor, "mission.manage");
  const found = await db.mission.findUnique({
    where: { id: missionId },
    select: {
      ...missionSelect,
      attendances: {
        where: { removedAt: null },
        select: {
          id: true,
          state: true,
          role: true,
          roleReference: { select: roleReferenceSelect },
          startTime: true,
          endTime: true,
          minutes: true,
          person: {
            select: {
              id: true,
              ref: true,
              firstName: true,
              lastName: true,
              usageName: true,
              status: true,
              archivedAt: true,
              leftAt: true,
            },
          },
        },
      },
    },
  });
  if (!found) return null;
  const { attendances, ...mission } = found;
  const roles = await preciseRolesOn(
    db,
    attendances.map((l) => l.person.id),
    mission.date,
  );
  const rolesOf = (personId: string, precise: PreciseRole | null) => {
    const held = roles.get(personId) ?? [];
    // Noted, then lost: still hers for this mission.
    return precise && !held.some((r) => r.id === precise.id) ? [...held, precise] : held;
  };
  const lines = attendances
    .map(({ person, ...line }) => ({ line, person, lastName: person.usageName ?? person.lastName }))
    .sort(
      (a, b) =>
        a.lastName.localeCompare(b.lastName, "fr") ||
        a.person.firstName.localeCompare(b.person.firstName, "fr") ||
        a.person.ref.localeCompare(b.person.ref),
    )
    .map(({ line, person, lastName }) => ({
      line,
      person,
      lastName,
      precise: line.roleReference && preciseRole(line.roleReference),
    }))
    .map(({ line, person, lastName, precise }) => ({
      id: line.id,
      ref: person.ref,
      name: `${person.firstName} ${lastName}`,
      personStatus: person.status,
      archived: person.archivedAt !== null,
      state: line.state,
      role: line.role,
      precise,
      roles: rolesOf(person.id, precise),
      startTime: line.startTime,
      endTime: line.endTime,
      minutes: line.minutes,
      canBePresent: canBePresent(person, mission.date),
    }));
  const countOf = (state: MissionAttendanceState) => lines.filter((l) => l.state === state).length;
  return { ...toRow(mission, countOf, today), lines };
}

/**
 * People who can be put on a mission, directory fields only, by last name.
 * With a mission: those who can join it on its date and are not on its list.
 * Without: also those who left, the date decides (`canJoinMission`).
 */
export async function missionCandidates(
  db: DbOrTx,
  actor: Actor,
  q: { missionId?: string },
): Promise<MissionCandidate[]> {
  authorize(actor, "mission.manage");
  const ctx = { day: toParisDay(), newVolunteerMonths: await newVolunteerMonths(db) };
  const free =
    q.missionId === undefined
      ? Prisma.sql`TRUE`
      : Prisma.sql`EXISTS (
          SELECT 1 FROM missions m
          WHERE m.id = ${q.missionId}
            AND (p.status <> 'LEFT'::"PersonStatus" OR p.left_at >= m.date)
            AND NOT EXISTS (
              SELECT 1 FROM mission_attendances ma
              WHERE ma.mission_id = m.id AND ma.person_id = p.id AND ma.removed_at IS NULL
            )
        )`;
  return db.$queryRaw<MissionCandidate[]>`
    SELECT p.id, p.ref, p.first_name AS "firstName",
      COALESCE(p.usage_name, p.last_name) AS "lastName",
      p.status::text AS status, p.left_at AS "leftAt"
    FROM persons p
    WHERE ${visibleSql(actor, "person.directory.read", ctx)}
      AND p.archived_at IS NULL
      AND p.status <> 'CANDIDATE'::"PersonStatus"
      AND ${free}
    ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)),
      binivol_normalize(p.first_name), p.id`;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Locks the mission until the end of the transaction, then reads it. Refuses a cancelled one. */
async function lockMission(tx: Tx, missionId: string) {
  await tx.$queryRaw`SELECT id FROM missions WHERE id = ${missionId} FOR UPDATE`;
  const mission = await tx.mission.findUnique({ where: { id: missionId } });
  if (!mission) throw new DomainError("NOT_FOUND", "Mission introuvable.");
  if (mission.cancelledAt) throw new DomainError("INVALID_DATA", RELOAD_REFUSALS.CANCELLED);
  return mission;
}

/**
 * Locks people, in id order: a change of status, a departure or the GDPR purge
 * comes first or waits. Always after the mission, and before reading the lines.
 */
async function lockPeople(tx: Tx, where: Prisma.Sql) {
  await tx.$queryRaw`SELECT p.id FROM persons p WHERE ${where} ORDER BY p.id FOR SHARE`;
}

/** The people of these lines of the mission. */
const peopleOfLines = (missionId: string, lineIds: readonly string[]) => Prisma.sql`p.id IN (
  SELECT ma.person_id FROM mission_attendances ma
  WHERE ma.mission_id = ${missionId} AND ma.id = ANY(${[...lineIds]}))`;

/** Call it once the people are locked. */
async function requireCanBePresent(tx: Tx, personIds: string[], date: Date) {
  if (personIds.length === 0) return;
  const people = await tx.person.findMany({
    where: { id: { in: personIds } },
    select: { status: true, leftAt: true },
  });
  if (people.every((p) => canBePresent(p, date))) return;
  throw new DomainError("INVALID_DATA", RELOAD_REFUSALS.CANNOT_BE_PRESENT);
}

/** Each role is one the person can have on this day. One noted already is not asked again. */
async function requireRoles(
  tx: Tx,
  chosen: { personId: string; roleReferenceId: string }[],
  day: Date,
) {
  if (chosen.length === 0) return;
  const personIds = chosen.map((c) => c.personId);
  const roles = await preciseRolesOn(tx, personIds, day);
  const refused = chosen.filter(
    (c) => !roles.get(c.personId)?.some((r) => r.id === c.roleReferenceId),
  );
  if (refused.length === 0) return;
  const people = await tx.person.findMany({
    where: { id: { in: refused.map((c) => c.personId) } },
    orderBy: [{ lastName: "asc" }, { id: "asc" }],
    select: { firstName: true, lastName: true, usageName: true },
  });
  throw new DomainError(
    "INVALID_DATA",
    roleNotHeld(people.map((p) => `${p.firstName} ${p.usageName ?? p.lastName}`)),
  );
}

const NO_OWN_HOURS = { startTime: null, endTime: null, minutes: null };

/**
 * Puts people on the list: a new line, or the removed one again with the
 * default values. Those already there are left as they are. One person who
 * cannot join refuses them all. A trainee comes to a « poste » as a trainee,
 * who has a PSE on that day as « PSE » (ADR-102).
 * Returns how many were added.
 */
async function addPeople(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  mission: { id: string; date: Date; type: MissionType },
  personIds: readonly string[],
  today: Date,
): Promise<number> {
  const wanted = [...new Set(personIds)];
  await lockPeople(tx, Prisma.sql`p.id = ANY(${wanted})`);
  const existing = new Map(
    (
      await tx.missionAttendance.findMany({
        where: { missionId: mission.id, personId: { in: wanted } },
      })
    ).map((l) => [l.personId, l]),
  );
  const ids = wanted.filter((id) => existing.get(id)?.removedAt !== null);
  if (ids.length === 0) return 0;

  const [facts, persons] = await Promise.all([
    loadPersonFactsMany(tx, ids, today),
    tx.person.findMany({ where: { id: { in: ids } }, select: { id: true, leftAt: true } }),
  ]);
  const leftAt = new Map(persons.map((p) => [p.id, p.leftAt]));
  for (const id of ids) {
    const person = facts.get(id);
    if (person) authorize(actor, "person.directory.read", { person });
    if (!person || !canJoinMission({ ...person, leftAt: leftAt.get(id) ?? null }, mission.date)) {
      throw new DomainError(
        "INVALID_DATA",
        "Cette personne ne peut pas être ajoutée à cette mission.",
      );
    }
  }

  const trainees =
    mission.type === "POSTE" ? await openTraineeIds(tx, ids, today) : new Set<string>();
  const others = ids.filter((id) => !trainees.has(id));
  const roles = await defaultRolesOn(tx, others, mission.date);
  const defaultsOf = (personId: string) => ({
    state: defaultAttendanceState(mission.date, today),
    role: trainees.has(personId) ? ("TRAINEE" as const) : ("VOLUNTEER" as const),
    roleReferenceId: roles.get(personId) ?? null,
    ...NO_OWN_HOURS,
    updatedById: actor.userId,
  });
  const created = await tx.missionAttendance.createManyAndReturn({
    data: ids
      .filter((id) => !existing.has(id))
      .map((personId) => ({
        ...defaultsOf(personId),
        missionId: mission.id,
        personId,
        createdById: actor.userId,
      })),
  });
  for (const line of created) audit.created("MissionAttendance", line.id, line);
  for (const id of ids) {
    const before = existing.get(id);
    if (!before) continue;
    const data = { ...defaultsOf(id), removedAt: null, removedById: null };
    await tx.missionAttendance.update({ where: { id: before.id }, data });
    // Put back with the role she had, the trigger `binivol_attendance_role` has just taken it away.
    if (data.roleReferenceId && data.roleReferenceId === before.roleReferenceId)
      await tx.missionAttendance.update({
        where: { id: before.id },
        data: { roleReferenceId: data.roleReferenceId },
      });
    audit.updated("MissionAttendance", before.id, before, data);
  }
  return ids.length;
}

/**
 * The columns of a mission, without anything else the caller's object may hold.
 * The commitment time is computed here, never received. Without hours, those
 * of `before` are kept with its length, which only an old mission may ask for.
 */
function missionData(
  input: MissionFields,
  before?: MissionFields & { durationMinutes: number },
): MissionFields & { durationMinutes: number } {
  const { startTime, endTime } = input;
  const minutes = engagementMinutes(startTime, endTime);
  const kept = before?.endTime === null && !startTime && !endTime ? before : null;
  const hours =
    minutes === null
      ? kept && { startTime: kept.startTime, endTime: null, durationMinutes: kept.durationMinutes }
      : { startTime, endTime, durationMinutes: minutes };
  if (!hours) throw new DomainError("INVALID_DATA", NO_HOURS);
  if (input.organizer === null && before?.organizer !== null)
    throw new DomainError("INVALID_DATA", "Choisis pour qui est la mission.");
  return {
    type: input.type,
    name: input.name,
    date: input.date,
    ...hours,
    organizer: input.organizer,
    organizerOther: input.organizerOther,
    place: input.place,
  };
}

/** Creates a mission with its people (possibly nobody) and returns its id. */
export async function createMission(
  db: Db,
  actor: Actor,
  input: MissionInput & { personIds: string[] },
  today: Date = toParisDay(),
): Promise<string> {
  authorize(actor, "mission.manage");
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    const mission = await tx.mission.create({
      data: { ...missionData(input), createdById: actor.userId, updatedById: actor.userId },
    });
    audit.created("Mission", mission.id, mission);
    await addPeople(tx, audit, actor, mission, input.personIds, today);
    return mission.id;
  });
}

/** The fields of the form, without anything else the object may hold. */
const fieldsOf = (m: MissionFields): MissionFields => ({
  type: m.type,
  name: m.name,
  date: m.date,
  startTime: m.startTime,
  endTime: m.endTime,
  organizer: m.organizer,
  organizerOther: m.organizerOther,
  place: m.place,
});
const sameFields = (a: MissionFields, b: MissionFields) =>
  JSON.stringify(fieldsOf(a)) === JSON.stringify(fieldsOf(b));

/**
 * Changes a mission, unless it is no longer the one `seen` on the page. Its
 * lines stay as they are: people without own hours follow the new ones, those
 * with own hours keep theirs, and the form says so before saving. A mission
 * with confirmed people does not move to the future, nor past the departure of
 * somebody present.
 */
export async function updateMission(
  db: Db,
  actor: Actor,
  input: MissionFields & { missionId: string; seen: MissionFields },
  today: Date = toParisDay(),
): Promise<MissionOutcome> {
  authorize(actor, "mission.manage");
  return withAudit(db, auditActor(actor), async (tx, audit): Promise<MissionOutcome> => {
    const before = await lockMission(tx, input.missionId);
    if (!sameFields(before, input.seen)) {
      // The same save sent twice.
      if (sameFields(before, input)) return { status: "saved" };
      const author =
        before.updatedById &&
        (await tx.user.findUnique({ where: { id: before.updatedById }, select: { name: true } }));
      return {
        status: "changed",
        mission: { ...fieldsOf(before), durationMinutes: before.durationMinutes },
        by: author ? author.name : null,
      };
    }
    if (input.date > today) {
      const confirmed = await tx.missionAttendance.count({
        where: { missionId: before.id, removedAt: null, state: { not: "REGISTERED" } },
      });
      if (confirmed > 0) {
        throw new DomainError(
          "INVALID_DATA",
          "Des présences sont déjà confirmées. Choisis une date passée ou aujourd'hui.",
        );
      }
    }
    if (input.date.getTime() !== before.date.getTime()) {
      const present = await tx.missionAttendance.findMany({
        where: { missionId: before.id, removedAt: null, state: "PRESENT" },
        select: { personId: true },
      });
      const personIds = present.map((l) => l.personId);
      await lockPeople(tx, Prisma.sql`p.id = ANY(${personIds})`);
      await requireCanBePresent(tx, personIds, input.date);
    }
    const data = missionData(input, before);
    if (audit.updated("Mission", before.id, { ...before }, { ...data }) > 0)
      await tx.mission.update({
        where: { id: before.id },
        data: { ...data, updatedById: actor.userId },
      });
    return { status: "saved" };
  });
}

/** Cancels a mission for good. Its lines are kept and count nowhere. */
export async function cancelMission(
  db: Db,
  actor: Actor,
  input: { missionId: string; reason: string },
): Promise<void> {
  authorize(actor, "mission.manage");
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const { id } = await lockMission(tx, input.missionId);
    await tx.mission.update({
      where: { id },
      data: {
        cancelledAt: new Date(),
        cancelledById: actor.userId,
        cancelReason: input.reason,
        updatedById: actor.userId,
      },
    });
    audit.cancelled("Mission", id, input.reason);
  });
}

/** Adds people to a mission. Returns how many were not on the list yet. */
export async function registerPeople(
  db: Db,
  actor: Actor,
  input: { missionId: string; personIds: string[] },
  today: Date = toParisDay(),
): Promise<number> {
  authorize(actor, "mission.manage");
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    const mission = await lockMission(tx, input.missionId);
    return addPeople(tx, audit, actor, mission, input.personIds, today);
  });
}

/**
 * Puts a trainee on a « poste » to come, as a trainee: a new line, or the role
 * of the one she has. Already there as a trainee: nothing changes. Refused
 * before the discovery of the gear, and where she is marked absent.
 */
export async function placeTrainee(
  db: Db,
  actor: Actor,
  input: { personId: string; missionId: string },
  today: Date = toParisDay(),
): Promise<void> {
  authorize(actor, "mission.manage");
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const mission = await lockMission(tx, input.missionId);
    if (mission.type !== "POSTE" || mission.date < today)
      throw new DomainError("INVALID_DATA", "Choisis un poste à venir.");
    await lockPeople(tx, Prisma.sql`p.id = ${input.personId}`);
    if (!(await openTraineeIds(tx, [input.personId], today)).has(input.personId))
      throw new DomainError("INVALID_DATA", "Son parcours n'est plus ouvert. Recharge la page.");
    const geared = await tx.traineeTrack.count({
      where: { personId: input.personId, endedOn: null, gearDoneOn: { not: null } },
    });
    if (geared === 0)
      throw new DomainError(
        "INVALID_DATA",
        "Le poste vient après la découverte du matériel. Recharge la page.",
      );
    // Checks her too; nothing when she is on the list already.
    if ((await addPeople(tx, audit, actor, mission, [input.personId], today)) > 0) return;
    const line = await tx.missionAttendance.findFirstOrThrow({
      where: { missionId: mission.id, personId: input.personId, removedAt: null },
    });
    if (line.state === "ABSENT")
      throw new DomainError(
        "INVALID_DATA",
        "Cette personne est notée absente à ce poste. Choisis-en un autre.",
      );
    if (line.role === "TRAINEE") return;
    const [facts] = [...(await loadPersonFactsMany(tx, [input.personId], today)).values()];
    if (facts) authorize(actor, "person.directory.read", { person: facts });
    const data = { role: "TRAINEE" as const, roleReferenceId: null, updatedById: actor.userId };
    await tx.missionAttendance.update({ where: { id: line.id }, data });
    audit.updated("MissionAttendance", line.id, line, data);
  });
}

interface Hours {
  startTime: string | null;
  endTime: string | null;
}

/** What is stored of the own hours sent: nothing when absent, or the same as the mission's. */
function ownHours(
  line: AttendanceChange,
  before: Hours & { minutes: number | null },
  mission: Hours,
): Hours & { minutes: number | null } {
  if (line.state !== "PRESENT" || line.asMission) return NO_OWN_HOURS;
  const { startTime, endTime } = line;
  if (startTime === null && endTime === null)
    // A length noted before stays until her hours are given.
    return { ...NO_OWN_HOURS, minutes: before.startTime === null ? before.minutes : null };
  if (startTime === mission.startTime && endTime === mission.endTime) return NO_OWN_HOURS;
  const minutes = engagementMinutes(startTime, endTime);
  if (minutes === null) throw new DomainError("INVALID_DATA", NO_HOURS);
  return { startTime, endTime, minutes };
}

/**
 * Saves the states, roles and own hours of a list, all or nothing. Returns how
 * many lines changed.
 *
 * Refused when a line is no longer what the page showed: removed, or with
 * another state, role or own hours. One exception, the same save sent twice:
 * the line is already exactly as wanted.
 */
export async function saveAttendance(
  db: Db,
  actor: Actor,
  input: { missionId: string; lines: AttendanceChange[] },
  today: Date = toParisDay(),
): Promise<number> {
  authorize(actor, "mission.manage");
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    const mission = await lockMission(tx, input.missionId);
    if (mission.date > today && input.lines.some((l) => l.state !== "REGISTERED")) {
      throw new DomainError(
        "INVALID_DATA",
        "Tu pourras confirmer les présences le jour de la mission.",
      );
    }
    const ids = [...new Set(input.lines.map((l) => l.attendanceId))];
    await lockPeople(tx, peopleOfLines(mission.id, ids));
    const current = new Map(
      (
        await tx.missionAttendance.findMany({
          where: { missionId: mission.id, removedAt: null, id: { in: ids } },
        })
      ).map((l) => [l.id, l]),
    );
    // Unknown, removed, of another mission, or sent twice.
    if (current.size !== input.lines.length) throw staleList();

    const becomePresent: string[] = [];
    const newRoles: { personId: string; roleReferenceId: string }[] = [];
    const changes: { id: string; data: Prisma.MissionAttendanceUncheckedUpdateInput }[] = [];
    for (const line of input.lines) {
      const before = current.get(line.attendanceId);
      if (!before) throw staleList();
      const asLoaded =
        before.state === line.from &&
        before.role === line.fromRole &&
        before.roleReferenceId === line.fromRoleReferenceId &&
        before.startTime === line.fromStartTime &&
        before.endTime === line.fromEndTime &&
        before.minutes === line.fromMinutes;
      // Sent back as loaded: left alone, even own hours the mission's have caught up with.
      const untouched =
        !line.asMission &&
        line.state === line.from &&
        line.role === line.fromRole &&
        line.roleReferenceId === line.fromRoleReferenceId &&
        line.startTime === line.fromStartTime &&
        line.endTime === line.fromEndTime;
      if (asLoaded && untouched) continue;
      const data = {
        state: line.state,
        role: line.role,
        roleReferenceId: line.role === "TRAINEE" ? null : line.roleReferenceId,
        ...ownHours(line, before, mission),
      };
      if (audit.updated("MissionAttendance", before.id, before, data) === 0) continue;
      if (!asLoaded) throw staleList();
      if (line.state === "PRESENT" && before.state !== "PRESENT") {
        becomePresent.push(before.personId);
      }
      if (data.roleReferenceId && data.roleReferenceId !== before.roleReferenceId) {
        newRoles.push({ personId: before.personId, roleReferenceId: data.roleReferenceId });
      }
      changes.push({ id: before.id, data });
    }
    await requireCanBePresent(tx, becomePresent, mission.date);
    await requireRoles(tx, newRoles, mission.date);
    for (const { id, data } of changes) {
      await tx.missionAttendance.update({
        where: { id },
        data: { ...data, updatedById: actor.userId },
      });
    }
    return changes.length;
  });
}

/** Takes a person off the list. The line is kept; already removed, nothing happens. */
export async function removeFromMission(
  db: Db,
  actor: Actor,
  input: { missionId: string; attendanceId: string },
): Promise<void> {
  authorize(actor, "mission.manage");
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const mission = await lockMission(tx, input.missionId);
    await lockPeople(tx, peopleOfLines(mission.id, [input.attendanceId]));
    const before = await tx.missionAttendance.findFirst({
      where: { id: input.attendanceId, missionId: mission.id },
    });
    if (!before) throw staleList();
    if (before.removedAt) return;
    const data = { removedAt: new Date(), removedById: actor.userId };
    await tx.missionAttendance.update({
      where: { id: before.id },
      data: { ...data, updatedById: actor.userId },
    });
    audit.updated("MissionAttendance", before.id, before, data);
  });
}
