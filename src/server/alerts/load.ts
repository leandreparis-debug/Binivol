import { Prisma } from "@/generated/prisma/client";
import type { Profile } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { automationSettings, type AutomationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import type { OverdueErasure } from "../erasure";
import { ALERT_TOPIC_ACTION, type AlertTopic } from "../policy/alerts";
import { can, canSome } from "../policy/can";
import { concernsActor, concernsSql, staffedProfiles, type PersonTopic } from "../policy/concern";
import type { Actor } from "../policy/types";
import { visibleSql, type VisibilityContext } from "../policy/visibility";
import { alertSensitiveFacts, erasureOverdue, markedPeople } from "../sensitive";
import { numericSettings, type NumericSettings } from "../settings";
import { openTraineeIds } from "../services/trainees";
import {
  personAlerts,
  referenceAlerts,
  sortAlerts,
  type Alert,
  type AlertConfig,
  type AlertPerson,
  type AlertReference,
} from "./rules";

/**
 * Alert engine, loading part (step 12). Everything is loaded in a fixed number
 * of grouped queries (no N+1), then evaluated by the pure rules. An alert is
 * kept when its topic's action (`policy/alerts.ts`) is allowed on the person
 * and, for « Pour moi », when it concerns the actor (`policy/concern.ts`):
 * both decided **in SQL**.
 */

export interface LoadedAlert extends Alert {
  /** Owner of the person's open candidacy, or of the latest one (« responsable » filter). */
  ownerId: string | null;
  /** Her NIVOL as it is, to correct it; null without one, or for the reference list. */
  nivol: string | null;
}

/**
 * `mine` (« Pour moi »): what the actor's functions follow, the integration of
 * the candidates she is in charge of, and what nobody follows. `all` (« Toutes »): every alert, the same for everybody.
 */
export type AlertScope = "mine" | "all";

const PERSON_TOPICS: readonly PersonTopic[] = ["training", "integration", "admin"];

/** What a caller that computes more than the alerts has already read. */
export interface AlertContext {
  numeric: NumericSettings;
  automation: AutomationSettings;
  /** `staffedProfiles`. */
  staffed: ReadonlySet<Profile>;
}

function alertConfig(numeric: NumericSettings, auto: AutomationSettings, day: Date): AlertConfig {
  return {
    day,
    alertDays: numeric.alertDays,
    coreCodes: auto.coreTrainingCodes,
    companions: auto.requiredCompanions,
    disabled: new Set(auto.alertRulesDisabled),
    erasureOn: auto.sensitiveErasure === "ON",
  };
}

/** The whole reference list, with prerequisites, by id. */
export async function loadAlertReferences(db: DbOrTx): Promise<Map<string, AlertReference>> {
  const items = await db.referenceItem.findMany({
    select: {
      id: true,
      code: true,
      label: true,
      kind: true,
      active: true,
      forbiddenForMinors: true,
      validityMonths: true,
      expiresEndOfYear: true,
      prerequisites: { select: { prerequisiteId: true } },
    },
  });
  return new Map(
    items.map((i) => [
      i.id,
      {
        id: i.id,
        code: i.code,
        label: i.label,
        kind: i.kind,
        active: i.active,
        forbiddenForMinors: i.forbiddenForMinors,
        validityMonths: i.validityMonths,
        expiresEndOfYear: i.expiresEndOfYear,
        prerequisiteIds: i.prerequisites.map((p) => p.prerequisiteId),
      },
    ]),
  );
}

/**
 * Snapshots of the given people, in seven grouped queries. `erasureOn`: also
 * looks for the overdue erasures, among the few people who carry the mark.
 */
export async function loadAlertPeople(
  db: DbOrTx,
  ids: readonly string[],
  day: Date,
  options: { erasureOn?: boolean } = {},
): Promise<{ people: AlertPerson[]; owners: Map<string, string | null> }> {
  if (ids.length === 0) return { people: [], owners: new Map() };
  const list = [...ids];
  const [persons, records, appointments, candidacies, followUps, sensitive] = await Promise.all([
    db.person.findMany({
      where: { id: { in: list } },
      select: {
        id: true,
        ref: true,
        firstName: true,
        lastName: true,
        usageName: true,
        status: true,
        nivol: true,
        email: true,
        regularMinorSupervisor: true,
        purgeEligibleAt: true,
        pauseUntil: true,
      },
    }),
    db.trainingRecord.findMany({
      where: {
        personId: { in: list },
        cancelledAt: null,
        // The old version left the registrations of a cancelled date: nobody is expected there.
        NOT: { result: "REGISTERED", session: { cancelledAt: { not: null } } },
      },
      select: {
        personId: true,
        referenceId: true,
        result: true,
        date: true,
        expiresAt: true,
        session: { select: { startDate: true } },
      },
    }),
    db.appointment.findMany({
      where: { personId: { in: list }, cancelledAt: null },
      select: { personId: true, referenceId: true, startDate: true, endDate: true },
    }),
    db.candidacy.findMany({
      where: { personId: { in: list } },
      orderBy: { createdAt: "desc" },
      select: { personId: true, ownerId: true, closedAt: true, followUpAt: true },
    }),
    db.followUp.findMany({
      where: {
        personId: { in: list },
        doneAt: null,
        cancelledAt: null,
        scheduledAt: { not: null },
      },
      select: { personId: true, scheduledAt: true },
    }),
    alertSensitiveFacts(db, list, day),
  ]);
  const trainees = await openTraineeIds(db, list, day);
  const overdue = new Map<string, OverdueErasure | null>();
  if (options.erasureOn) {
    for (const id of await markedPeople(db, list)) {
      overdue.set(id, await erasureOverdue(db, id, day));
    }
  }

  const group = <T extends { personId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const bucket = map.get(row.personId) ?? [];
      bucket.push(row);
      map.set(row.personId, bucket);
    }
    return map;
  };
  const recordsBy = group(records);
  const appointmentsBy = group(appointments);
  const candidaciesBy = group(candidacies);
  const followUpsBy = group(followUps);
  const owners = new Map<string, string | null>();

  const people = persons.map((p): AlertPerson => {
    const facts = sensitive.get(p.id);
    const personCandidacies = candidaciesBy.get(p.id) ?? [];
    const open = personCandidacies.find((c) => c.closedAt === null);
    owners.set(p.id, (open ?? personCandidacies[0])?.ownerId ?? null);
    return {
      ...p,
      regularMinorSupervisor: p.regularMinorSupervisor === true,
      age: facts?.age ?? null,
      b3CheckedAt: facts?.b3CheckedAt ?? null,
      parentalAuthorization: facts?.parentalAuthorization ?? false,
      birthErased: facts?.birthErased ?? false,
      overdueErasure: overdue.get(p.id) ?? null,
      trainee: trainees.has(p.id),
      records: (recordsBy.get(p.id) ?? []).map((r) => ({
        referenceId: r.referenceId,
        result: r.result,
        date: r.date,
        expiresAt: r.expiresAt,
        cancelledAt: null,
        sessionStart: r.session?.startDate ?? null,
      })),
      appointments: appointmentsBy.get(p.id) ?? [],
      candidacyFollowUpAt: open?.followUpAt ?? null,
      plannedFollowUps: (followUpsBy.get(p.id) ?? []).flatMap((f) =>
        f.scheduledAt ? [f.scheduledAt] : [],
      ),
    };
  });
  return { people, owners };
}

/** People an alert may concern: present ones, and those who left with a passed purge date. */
function alertableSql(day: Date): Prisma.Sql {
  return Prisma.sql`p.archived_at IS NULL AND (
    p.status IN ('CANDIDATE'::"PersonStatus", 'ACTIVE'::"PersonStatus", 'PAUSED'::"PersonStatus", 'SUSPENDED'::"PersonStatus")
    OR (p.status = 'LEFT'::"PersonStatus" AND p.purge_eligible_at <= ${day}::date)
  )`;
}

/** For each person topic the actor may see, the ids of the people to check (SQL). */
async function peopleByTopic(
  db: DbOrTx,
  actor: Actor,
  ctx: VisibilityContext,
  only: readonly string[] | null,
  /** Functions held, for « Pour moi »; null for « Toutes ». */
  staffed: ReadonlySet<Profile> | null,
): Promise<Map<AlertTopic, Set<string>>> {
  const result = new Map<AlertTopic, Set<string>>();
  const restrict = only === null ? Prisma.empty : Prisma.sql`AND p.id = ANY(${[...only]}::text[])`;
  for (const topic of PERSON_TOPICS) {
    const action = ALERT_TOPIC_ACTION[topic];
    if (!canSome(actor, action)) continue;
    const mine = staffed
      ? Prisma.sql`AND ${concernsSql(actor, topic, staffed, ctx)}`
      : Prisma.empty;
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM persons p
      WHERE ${visibleSql(actor, action, ctx)} AND ${alertableSql(ctx.day)} ${mine} ${restrict}`;
    result.set(topic, new Set(rows.map((r) => r.id)));
  }
  return result;
}

/**
 * Alerts for the actor in a scope, sorted by priority. `personIds` restricts
 * the computation to some people (directory page, person header) and leaves
 * out the reference list alerts.
 */
export async function alertsFor(
  db: DbOrTx,
  actor: Actor,
  options: { day?: Date; personIds?: readonly string[]; scope: AlertScope; known?: AlertContext },
): Promise<LoadedAlert[]> {
  const day = options.day ?? toParisDay();
  const only = options.personIds ?? null;
  if (only !== null && only.length === 0) return [];
  const { known } = options;
  const [numeric, automation, staffed] = await Promise.all([
    known?.numeric ?? numericSettings(db),
    known?.automation ?? automationSettings(db),
    options.scope === "mine" ? (known?.staffed ?? staffedProfiles(db)) : null,
  ]);
  const config = alertConfig(numeric, automation, day);
  const ctx: VisibilityContext = { day, newVolunteerMonths: numeric.newVolunteerMonths };
  const kept = await peopleByTopic(db, actor, ctx, only, staffed);
  const ids = new Set<string>();
  for (const set of kept.values()) for (const id of set) ids.add(id);
  const references = await loadAlertReferences(db);
  const { people, owners } = await loadAlertPeople(db, [...ids], day, {
    erasureOn: config.erasureOn === true,
  });

  const alerts: LoadedAlert[] = [];
  for (const person of people) {
    for (const alert of personAlerts(person, references, config)) {
      if (kept.get(alert.topic)?.has(person.id)) {
        alerts.push({ ...alert, ownerId: owners.get(person.id) ?? null, nivol: person.nivol });
      }
    }
  }
  if (
    only === null &&
    can(actor, ALERT_TOPIC_ACTION.reference).allowed &&
    (staffed === null || concernsActor(actor, "reference", null, staffed))
  ) {
    for (const alert of referenceAlerts(references.values(), config)) {
      alerts.push({ ...alert, ownerId: null, nivol: null });
    }
  }
  return sortAlerts(alerts) as LoadedAlert[];
}

/** Number of alerts per person, whoever follows them (directory badge, person header). */
export async function alertCounts(
  db: DbOrTx,
  actor: Actor,
  personIds: readonly string[],
  day?: Date,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const alerts = await alertsFor(db, actor, {
    personIds,
    scope: "all",
    ...(day ? { day } : {}),
  });
  for (const a of alerts) {
    if (a.personId) counts.set(a.personId, (counts.get(a.personId) ?? 0) + 1);
  }
  return counts;
}

/** Whether the actor may open /alertes (at least one topic). */
export function canSeeAlerts(actor: Actor): boolean {
  return (
    PERSON_TOPICS.some((t) => canSome(actor, ALERT_TOPIC_ACTION[t])) ||
    can(actor, ALERT_TOPIC_ACTION.reference).allowed
  );
}
