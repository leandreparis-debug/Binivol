import { Prisma } from "@/generated/prisma/client";
import type { CandidacyStage, FollowUpKind, Profile } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { addDaysIso, isoDay, weekdayIndex } from "@/lib/todos";
import { dateKey, formationsHref } from "@/lib/trainingAddresses";
import type { LoadedAlert } from "../alerts/load";
import { shownAlertCodes, type AlertCode } from "../alerts/rules";
import { automationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import { dossierSignedDays } from "../dossier/signing";
import { authorize } from "../policy/can";
import {
  concernedPeople,
  concernsActor,
  concernsMission,
  staffedProfiles,
  type ConcernedPeople,
} from "../policy/concern";
import type { Actor } from "../policy/types";
import { visibleSql, type VisibilityContext } from "../policy/visibility";
import { candidacyLastDay, dossierLinksUnsigned } from "../reminders/engine";
import { todoRepository } from "../repositories/todoRepository";
import { numericSettings, type NumericSettings } from "../settings";
import {
  buildLines,
  candidateStep,
  corrections,
  keptRows,
  matchingCorrections,
  type ArrivalFacts,
  type CandidateStep,
  type CorrectionGroup,
  type GearFact,
  type LineGroup,
  type MissionFact,
  type PauseFact,
  type PointFact,
  type ResultFact,
  type TodayLine,
  type TodoFact,
  type TraineeStep,
} from "../today";
import { alertsFor, matchesFilters, personOfFilter, type AlertFilters } from "./alerts";
import { comingMissions, missionsToConfirm } from "./missions";
import { inTrackSql, loadTracks } from "./trainees";
import { comingDates, pendingResults } from "./trainingDates";

/**
 * « Aujourd'hui », reading part: the facts of the lines, kept when they are
 * mine, then given to the pure rules (`../today.ts`). The page and the badge of
 * the menu call the same function, on every page: a fixed number of queries,
 * whatever the number of people.
 *
 * « Mine » hides nothing from anybody: a function only sorts the work
 * (`policy/concern.ts`), and what nobody follows reaches everybody. Only a
 * private task exists for its author alone.
 */

/** Last day of the lines. */
const sundayOf = (today: string) =>
  new Date(`${addDaysIso(today, 6 - weekdayIndex(today))}T00:00:00.000Z`);

/** Neither suspended nor inactive: who has a point to do, or a next step as a trainee. */
const FOLLOWED = Prisma.sql`p.status IN ('ACTIVE'::"PersonStatus", 'PAUSED'::"PersonStatus")`;

const NAME = Prisma.sql`p.first_name || ' ' || COALESCE(p.usage_name, p.last_name)`;

/** Read once for the lines, then given to the corrections and to « À venir » of the same page. */
export interface TodayContext {
  numeric: NumericSettings;
  staffed: ReadonlySet<Profile>;
  /** The people each topic concerns the actor about. */
  concerned: ConcernedPeople;
}

async function readContext(db: DbOrTx, actor: Actor, day: Date): Promise<TodayContext> {
  const [numeric, staffed] = await Promise.all([numericSettings(db), staffedProfiles(db)]);
  const { newVolunteerMonths } = numeric;
  return {
    numeric,
    staffed,
    concerned: await concernedPeople(db, actor, staffed, { day, newVolunteerMonths }),
  };
}

/** What every read below shares. */
interface Reading {
  actor: Actor;
  day: Date;
  /** Lines stop here. */
  until: Date;
  ctx: VisibilityContext & Pick<NumericSettings, "alertDays">;
}

/** Tasks of my own list. A private task of somebody else is never in it. */
async function todoFacts(db: DbOrTx, { actor, until }: Reading): Promise<TodoFact[]> {
  const rows = await todoRepository(db).dueIn(actor.userId, until);
  return rows.map(({ dueDate, person, assignedById, assignedBy, ...todo }) => ({
    ...todo,
    dueDate: isoDay(dueDate),
    assignedBy: assignedById === actor.userId ? null : assignedBy,
    person: person === null ? null : { name: person },
  }));
}

/** The earliest open point of each person (`followUpBoard`, up to Sunday). */
async function pointFacts(
  db: DbOrTx,
  { actor, until, ctx }: Reading,
  integration: ReadonlySet<string>,
): Promise<PointFact[]> {
  const rows = await db.$queryRaw<
    (Omit<PointFact, "kind"> & { kind: FollowUpKind; ownerId: string | null })[]
  >`
    SELECT DISTINCT ON (p.id) f.id, p.id AS "personId", p.ref, ${NAME} AS name, p.phone, p.email,
      f.kind::text AS kind, f.scheduled_at AS "scheduledAt", c.owner_id AS "ownerId", u.name AS owner,
      (SELECT min(o.scheduled_at) FROM follow_ups o
        WHERE o.person_id = p.id AND o.id <> f.id
          AND o.done_at IS NULL AND o.cancelled_at IS NULL) AS "otherOpenAt"
    FROM follow_ups f
    JOIN persons p ON p.id = f.person_id
    LEFT JOIN LATERAL (
      SELECT owner_id FROM candidacies c WHERE c.person_id = p.id ORDER BY c.created_at DESC LIMIT 1
    ) c ON TRUE
    LEFT JOIN users u ON u.id = c.owner_id
    WHERE ${visibleSql(actor, "followUp.manage", ctx)} AND p.archived_at IS NULL
      AND ${FOLLOWED}
      AND f.done_at IS NULL AND f.cancelled_at IS NULL AND f.scheduled_at <= ${until}::date
    ORDER BY p.id, f.scheduled_at, f.created_at`;
  return rows
    .filter((r) => r.ownerId === actor.userId || integration.has(r.personId))
    .map(({ ownerId, owner, ...point }) => ({
      ...point,
      owner: ownerId === actor.userId ? "toi" : owner,
    }));
}

/**
 * Open candidacies, and signed dossiers to countersign whatever became of the
 * candidacy. `integration`: these people only; null for everybody.
 */
async function arrivalFacts(
  db: DbOrTx,
  { actor, day, ctx }: Omit<Reading, "until">,
  integration: ReadonlySet<string> | null,
): Promise<ArrivalFacts[]> {
  const [signedDays, rules] = await Promise.all([
    dossierSignedDays(db),
    db.reminderRule.findMany({
      where: { active: true, trigger: { in: ["CANDIDACY_IDLE", "DOSSIER_UNSIGNED"] } },
      select: { trigger: true, offsetDays: true },
    }),
  ]);
  const delay = (trigger: (typeof rules)[number]["trigger"]) => {
    const days = rules.filter((r) => r.trigger === trigger).map((r) => r.offsetDays);
    return days.length > 0 ? Math.min(...days) : null;
  };
  const delays = { unsigned: delay("DOSSIER_UNSIGNED"), idle: delay("CANDIDACY_IDLE") };
  const [rows, links] = await Promise.all([
    db.$queryRaw<
      {
        personId: string;
        ref: string;
        name: string;
        phone: string | null;
        email: string | null;
        candidacyId: string | null;
        stage: CandidacyStage;
        nextAction: string | null;
        followUpAt: Date | null;
        updatedAt: Date;
        lastEventAt: Date | null;
      }[]
    >`
      SELECT p.id AS "personId", p.ref, ${NAME} AS name, p.phone, p.email,
        c.id AS "candidacyId", c.stage::text AS stage, c.next_action AS "nextAction",
        c.follow_up_at AS "followUpAt", c.updated_at AS "updatedAt",
        (SELECT max(e.at) FROM candidacy_events e WHERE e.candidacy_id = c.id) AS "lastEventAt"
      FROM persons p
      LEFT JOIN candidacies c ON c.person_id = p.id AND c.closed_at IS NULL
      WHERE ${visibleSql(actor, "candidacy.manage", ctx)} AND p.archived_at IS NULL
        AND (c.id IS NOT NULL OR p.id = ANY(${[...signedDays.keys()]}::text[]))`,
    delays.unsigned === null ? [] : dossierLinksUnsigned(db, day, delays.unsigned),
  ]);
  const linkSentAt = new Map(links.map((l) => [l.person.id, l.createdAt]));
  return rows
    .filter((r) => !integration || integration.has(r.personId))
    .map((r) => ({
      personId: r.personId,
      ref: r.ref,
      name: r.name,
      phone: r.phone,
      email: r.email,
      signedOn: signedDays.get(r.personId) ?? null,
      candidacy: r.candidacyId
        ? {
            id: r.candidacyId,
            stage: r.stage,
            nextAction: r.nextAction,
            followUpAt: r.followUpAt && isoDay(r.followUpAt),
            lastActionOn: isoDay(candidacyLastDay(r.updatedAt, r.lastEventAt)),
          }
        : null,
      linkSentAt: linkSentAt.get(r.personId) ?? null,
      delays,
    }));
}

/**
 * The next step of every candidate, for the rows of « Candidats »: by
 * candidacy, or by person once her candidacy is closed. Only the people whose
 * candidacy the actor may manage (`visibleSql`), as in the list itself.
 */
export async function candidateSteps(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<Map<string, CandidateStep>> {
  const ctx = { ...(await numericSettings(db)), day };
  const facts = await arrivalFacts(db, { actor, day, ctx }, null);
  return new Map(facts.map((a) => [a.candidacy?.id ?? a.personId, candidateStep(a, isoDay(day))]));
}

/** Dates whose last day has come, with a result missing for somebody I follow. */
async function resultFacts(
  db: DbOrTx,
  { actor, ctx }: Reading,
  training: ReadonlySet<string>,
): Promise<ResultFact[]> {
  const dates = await pendingResults(db, actor, ctx);
  return dates
    .filter((d) => d.people.some((p) => training.has(p.personId)))
    .map((d) => ({
      sessionId: d.sessionId,
      referenceId: d.referenceId,
      code: d.code,
      start: isoDay(d.startDate),
      lastDay: isoDay(d.endDate ?? d.startDate),
      people: d.people.map((p) => ({
        recordId: p.recordId,
        personId: p.personId,
        ref: p.ref,
        name: p.name,
        comesBack: p.comesBackAfterMiss,
      })),
    }));
}

async function pauseFacts(
  db: DbOrTx,
  { until }: Reading,
  integration: ReadonlySet<string>,
): Promise<PauseFact[]> {
  const rows = await db.person.findMany({
    where: { archivedAt: null, status: "PAUSED", pauseUntil: { lte: until } },
    select: {
      id: true,
      ref: true,
      firstName: true,
      lastName: true,
      usageName: true,
      pauseUntil: true,
      nivol: true,
      legacyImport: true,
    },
  });
  return rows.flatMap((p) =>
    p.pauseUntil && integration.has(p.id)
      ? [
          {
            personId: p.id,
            ref: p.ref,
            name: `${p.firstName} ${p.usageName ?? p.lastName}`,
            until: isoDay(p.pauseUntil),
            nivol: p.nivol,
            legacyImport: p.legacyImport,
          },
        ]
      : [],
  );
}

async function gearFacts(
  db: DbOrTx,
  { actor, day, until, ctx }: Reading,
  trainee: ReadonlySet<string>,
): Promise<GearFact[]> {
  const rows = await db.$queryRaw<(Omit<GearFact, "plannedOn"> & { plannedOn: Date })[]>`
    SELECT p.id AS "personId", p.ref, ${NAME} AS name, t.gear_planned_on AS "plannedOn"
    FROM trainee_tracks t JOIN persons p ON p.id = t.person_id
    WHERE t.ended_on IS NULL AND t.gear_done_on IS NULL AND t.gear_planned_on <= ${until}::date
      AND ${visibleSql(actor, "trainee.manage", ctx)} AND ${inTrackSql(day)}
      AND ${FOLLOWED}`;
  return rows
    .filter((r) => trainee.has(r.personId))
    .map((r) => ({ ...r, plannedOn: isoDay(r.plannedOn) }));
}

export type LineCounts = Record<LineGroup, number>;

/** Everything I have to do up to Sunday, and how many in each group. */
export async function todayLines(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<{ lines: TodayLine[]; counts: LineCounts; context: TodayContext }> {
  authorize(actor, "todo.read");
  const today = isoDay(day);
  const context = await readContext(db, actor, day);
  const { staffed } = context;
  const { integration, training, trainee } = context.concerned;
  const reading: Reading = { actor, day, until: sundayOf(today), ctx: { ...context.numeric, day } };
  const [todos, points, arrivals, results, missions, pauses, gears] = await Promise.all([
    todoFacts(db, reading),
    pointFacts(db, reading, integration),
    arrivalFacts(db, reading, integration),
    resultFacts(db, reading, training),
    missionsToConfirm(db, actor, day),
    pauseFacts(db, reading, integration),
    gearFacts(db, reading, trainee),
  ]);
  const lines = buildLines(
    {
      todos,
      points,
      arrivals,
      results,
      missions: missions
        .filter((m) => concernsMission(actor, m, staffed))
        .map((m): MissionFact => ({
          id: m.id,
          name: m.name,
          date: isoDay(m.date),
          registered: m.registered,
        })),
      pauses,
      gears,
    },
    today,
  );
  const count = (group: LineGroup) => lines.filter((l) => l.group === group).length;
  return {
    lines,
    counts: { overdue: count("overdue"), today: count("today"), week: count("week") },
    context,
  };
}

// ---------------------------------------------------------------------------
// À corriger
// ---------------------------------------------------------------------------

/** The rows of `traineeBoard`, with the owner of their open or latest candidacy. */
async function traineeStepsOf(
  db: DbOrTx,
  actor: Actor,
  ctx: VisibilityContext,
  coreTrainingCodes: readonly string[],
): Promise<TraineeStep[]> {
  const people = await db.$queryRaw<Omit<TraineeStep, "steps">[]>`
    SELECT p.id AS "personId", p.ref, ${NAME} AS name,
      (SELECT c.owner_id FROM candidacies c WHERE c.person_id = p.id
        ORDER BY (c.closed_at IS NULL) DESC, c.created_at DESC LIMIT 1) AS "ownerId"
    FROM persons p
    WHERE ${visibleSql(actor, "trainee.manage", ctx)} AND ${inTrackSql(ctx.day)}
      AND ${FOLLOWED}
    ORDER BY p.last_name, p.first_name, p.ref`;
  const tracks = await loadTracks(
    db,
    people.map((p) => p.personId),
    ctx.day,
    coreTrainingCodes,
  );
  return people.flatMap((p) => {
    const track = tracks.get(p.personId);
    return track ? [{ ...p, steps: track.steps }] : [];
  });
}

export interface TodayCorrections {
  /** What the filters show. */
  groups: CorrectionGroup[];
  /** The counter « À corriger »: mine, without any filter. */
  mine: number;
  /** Rows of `groups`. */
  shown: number;
  /** Name of the person of the filter; null when unknown, or without this filter. */
  personName: string | null;
  /** The rules the filter names. */
  rules: AlertCode[];
}

const rowsOf = (groups: readonly CorrectionGroup[]) =>
  groups.reduce((total, g) => total + g.rows.length, 0);

/**
 * « À corriger ». `lines` are those of `todayLines`, for the same account and
 * day: what they tell is not repeated. « Toutes », or a rule, or a person,
 * shows every matching alert, those told by a line included.
 */
export async function todayCorrections(
  db: DbOrTx,
  actor: Actor,
  lines: readonly TodayLine[],
  filters: AlertFilters,
  day: Date = toParisDay(),
  /** Given by `todayLines`. */
  context?: TodayContext,
): Promise<TodayCorrections> {
  authorize(actor, "todo.read");
  const { numeric, staffed, concerned } = context ?? (await readContext(db, actor, day));
  const automation = await automationSettings(db);
  const everybody = filters.scope === "all";
  const [alerts, trainees, person] = await Promise.all([
    alertsFor(db, actor, { day, scope: filters.scope, known: { numeric, staffed, automation } }),
    traineeStepsOf(db, actor, { ...numeric, day }, automation.coreTrainingCodes),
    personOfFilter(db, filters),
  ]);
  // « Toutes » holds mine: no second computation of the alerts.
  const isMine = (a: LoadedAlert) =>
    a.topic === "reference" || a.personId === null
      ? concernsActor(actor, "reference", null, staffed)
      : concerned[a.topic].has(a.personId);
  const myAlerts = everybody ? alerts.filter(isMine) : alerts;
  const myTrainees = trainees.filter((t) => concerned.trainee.has(t.personId));
  const mine = corrections(myAlerts, lines, myTrainees, isoDay(day));

  const shown =
    everybody || filters.code || filters.personRef
      ? matchingCorrections(alerts, everybody ? trainees : myTrainees)
      : mine;
  const groups = keptRows(shown, (row) => matchesFilters(row, filters, actor, person));
  return {
    groups,
    mine: rowsOf(mine),
    shown: rowsOf(groups),
    personName: person?.name ?? null,
    rules: shownAlertCodes(automation.sensitiveErasure),
  };
}

// ---------------------------------------------------------------------------
// À venir
// ---------------------------------------------------------------------------

const COMING_DAYS = 14;
const COMING_LIMIT = 5;

export interface ComingItem {
  key: string;
  kind: "MISSION" | "TRAINING";
  /** `AAAA-MM-JJ`; today for a training that has already begun. */
  day: string;
  /** Name of the mission, or code of the training. */
  name: string;
  registered: number;
  href: string;
}

/** The next five missions and training dates within 14 days, the same for everybody. */
export async function comingUp(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
  /** Given by `todayLines`. */
  context?: Pick<TodayContext, "numeric">,
): Promise<ComingItem[]> {
  authorize(actor, "mission.manage");
  const today = isoDay(day);
  const until = new Date(`${addDaysIso(today, COMING_DAYS)}T00:00:00.000Z`);
  const numeric = context?.numeric ?? (await numericSettings(db));
  const [missions, dates] = await Promise.all([
    comingMissions(db, actor, day, until),
    comingDates(db, actor, { ...numeric, day }, until),
  ]);
  const items: ComingItem[] = [
    ...missions.map((m) => ({
      key: `mission:${m.id}`,
      kind: "MISSION" as const,
      day: isoDay(m.date),
      name: m.name,
      registered: m.registered,
      href: `/benevoles/missions/${m.id}`,
    })),
    ...dates.map((d) => ({
      key: `training:${d.sessionId ?? `${d.referenceId}|${isoDay(d.startDate)}`}`,
      kind: "TRAINING" as const,
      day: isoDay(d.startDate < day ? day : d.startDate),
      name: d.code,
      registered: d.registered,
      href: d.sessionId
        ? `/formations/sessions/${d.sessionId}`
        : formationsHref({ date: dateKey(d) }),
    })),
  ];
  return items
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.name.localeCompare(b.name, "fr")))
    .slice(0, COMING_LIMIT);
}
