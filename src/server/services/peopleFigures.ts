import { Prisma } from "@/generated/prisma/client";
import type { CandidacyStage, PersonStatus } from "@/generated/prisma/enums";
import { daysBetween, formatDate, toParisDay } from "@/lib/dates";
import { arrivalActivity, type ArrivalActivity } from "../dashboard/aggregates";
import { indicatorExpirySql, loadIndicators } from "../dashboard/indicators";
import {
  appointmentSql,
  closedSql,
  figureHref,
  figureIndicator,
  figureRange,
  figureSql,
  figureTitle,
  namedTrend,
  type FigureContext,
  type FigureQuery,
} from "../dashboard/peopleFigures";
import type { DbOrTx } from "../db";
import { dossiersToCountersign } from "../dossier/store";
import { authorize } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
import type { DayRange } from "./missionActivity";

/**
 * The people behind the figures of « Effectifs » (`/chiffres/liste`), and
 * their count. Both read the same condition (`figureSql`) after the same
 * visibility. A name, a status and one date: nothing sensitive is read.
 */

/** A number and the list it opens. */
export interface Figure {
  value: number;
  href: string;
}

export interface FigurePerson {
  ref: string;
  name: string;
  status: PersonStatus;
  archived: boolean;
  /** « Arrivée le 03/11/2026 ». */
  detail: string;
}

/** The conditions' context, with the day and the settings of the visibility. */
export interface PeopleContext extends FigureContext {
  newVolunteerMonths: number;
}

/** The candidates' figures follow the rule of the candidates. */
function visiblePeople(q: FigureQuery, actor: Actor, ctx: PeopleContext): Prisma.Sql {
  const ofCandidates = q.voir === "integration" || q.voir === "contresigner";
  return visibleSql(actor, ofCandidates ? "candidacy.manage" : "person.directory.read", ctx);
}

const countedSql = (q: FigureQuery, actor: Actor, ctx: PeopleContext) =>
  Prisma.sql`(${visiblePeople(q, actor, ctx)} AND ${figureSql(q, ctx)})`;

/** The activity of everybody arrived in the range: first training, otherwise wishes. */
async function arrivalsByActivity(
  db: DbOrTx,
  range: DayRange,
): Promise<Map<ArrivalActivity, string[]>> {
  const rows = await db.$queryRaw<{ id: string; perimeters: string[]; wishes: string[] }[]>`
    SELECT p.id,
      COALESCE((
        SELECT ri.perimeters::text[] FROM training_records tr
        JOIN reference_items ri ON ri.id = tr.reference_id
        WHERE tr.person_id = p.id AND tr.result = 'PASSED'::"TrainingResult"
          AND tr.cancelled_at IS NULL AND cardinality(ri.perimeters) > 0
        ORDER BY tr.date NULLS LAST, tr.created_at LIMIT 1), '{}') AS perimeters,
      ARRAY(
        SELECT w.label FROM person_wished_activities w
        WHERE w.person_id = p.id ORDER BY w.created_at) AS wishes
    FROM persons p
    WHERE p.entry_date >= ${range.from}::date AND p.entry_date < ${range.to}::date`;
  const activities = Map.groupBy(rows, (r) =>
    arrivalActivity({ firstTrainingPerimeters: r.perimeters, wishedActivities: r.wishes }),
  );
  return new Map([...activities].map(([activity, list]) => [activity, list.map((r) => r.id)]));
}

/** What the conditions of these figures need, for one day. They share one period. */
export async function figureContext(
  db: DbOrTx,
  queries: readonly FigureQuery[],
  day: Date,
): Promise<PeopleContext> {
  const byActivity = queries.find((q) => q.voir === "arrivees" && q.cle !== null);
  const range = byActivity && figureRange({ ...byActivity, mois: null }, day);
  const [settings, indicators, toCountersign, activities] = await Promise.all([
    numericSettings(db),
    loadIndicators(db),
    queries.some((q) => q.voir === "contresigner") ? dossiersToCountersign(db) : [],
    range ? arrivalsByActivity(db, range) : new Map<ArrivalActivity, string[]>(),
  ]);
  return {
    day,
    alertDays: settings.alertDays,
    newVolunteerMonths: settings.newVolunteerMonths,
    indicators,
    toCountersign,
    activities,
  };
}

/** The figure of each query, in the same order, in one read. */
export async function countFigures<const T extends readonly FigureQuery[]>(
  db: DbOrTx,
  actor: Actor,
  queries: T,
  ctx: PeopleContext,
): Promise<{ -readonly [K in keyof T]: Figure }> {
  authorize(actor, "dashboard.dlus.read");
  if (queries.length === 0) return [] as { -readonly [K in keyof T]: Figure };
  const counts = queries.map(
    (q) => Prisma.sql`count(*) FILTER (WHERE ${countedSql(q, actor, ctx)})::int`,
  );
  const [row] = await db.$queryRaw<{ counts: number[] }[]>`
    SELECT ARRAY[${Prisma.join(counts)}] AS counts FROM persons p`;
  const figures = queries.map((q, i) => ({ value: row?.counts[i] ?? 0, href: figureHref(q) }));
  return figures as { -readonly [K in keyof T]: Figure };
}

interface ListedPerson {
  id: string;
  ref: string;
  name: string;
  status: PersonStatus;
  archived: boolean;
  entryDate: Date | null;
  leftAt: Date | null;
}

export interface ClosedCandidacy {
  personId: string;
  stage: CandidacyStage;
  startedAt: Date;
  closedAt: Date;
}

/** Days from the first contact (or the creation) to the end, by the calendar. */
export const integrationDays = (c: ClosedCandidacy) =>
  Math.max(0, daysBetween(c.startedAt, c.closedAt));

/** The candidacies behind « Intégration », oldest closure first. */
export async function closedCandidacies(
  db: DbOrTx,
  actor: Actor,
  q: FigureQuery,
  ctx: PeopleContext,
): Promise<ClosedCandidacy[]> {
  authorize(actor, "dashboard.dlus.read");
  const range = figureRange(q, ctx.day);
  if (!range) return [];
  return db.$queryRaw<ClosedCandidacy[]>`
    SELECT c.person_id AS "personId", c.stage::text AS stage,
      COALESCE(c.first_contact_at, c.created_at) AS "startedAt", c.closed_at AS "closedAt"
    FROM candidacies c JOIN persons p ON p.id = c.person_id
    WHERE ${visiblePeople(q, actor, ctx)} AND ${closedSql(q.cle, range)}
    ORDER BY c.closed_at, c.id`;
}

const arrival = (p: ListedPerson) =>
  p.entryDate ? `Arrivée le ${formatDate(p.entryDate)}` : "Date d'arrivée inconnue";

/** The words beside each name, by person id. */
async function detailsOf(
  db: DbOrTx,
  actor: Actor,
  q: FigureQuery,
  ctx: PeopleContext,
  people: readonly ListedPerson[],
): Promise<(p: ListedPerson) => string> {
  const ids = people.map((p) => p.id);
  switch (q.voir) {
    case "expire": {
      const def = figureIndicator(q.cle, ctx.indicators);
      const rows = def
        ? await db.$queryRaw<{ id: string; expiry: Date | null }[]>`
            SELECT p.id, ${indicatorExpirySql(def, ctx.day)} AS expiry FROM persons p
            WHERE p.id = ANY(${ids}::text[])`
        : [];
      const expiry = new Map(rows.map((r) => [r.id, r.expiry]));
      return (p) => `Expire le ${formatDate(expiry.get(p.id))}`;
    }
    case "departs":
      return (p) => `Départ le ${formatDate(p.leftAt)}`;
    case "fidelisation":
      return (p) => `${arrival(p)}${p.leftAt ? `, départ le ${formatDate(p.leftAt)}` : ""}`;
    case "integration": {
      const closed = Map.groupBy(await closedCandidacies(db, actor, q, ctx), (c) => c.personId);
      const words = (c: ClosedCandidacy) => {
        if (c.stage === "ABANDONED") return `candidature abandonnée le ${formatDate(c.closedAt)}`;
        const days = integrationDays(c);
        return `intégration en ${String(days)} jour${days > 1 ? "s" : ""}`;
      };
      // Every one, oldest first: the rate counts candidacies, not people.
      return ({ id }) => {
        const text = (closed.get(id) ?? []).map(words).join(", puis ");
        return text.charAt(0).toUpperCase() + text.slice(1);
      };
    }
    case "nomination": {
      const rows = await db.$queryRaw<{ id: string; label: string; startDate: Date | null }[]>`
        SELECT a.person_id AS id, ri.label, a.start_date AS "startDate"
        FROM appointments a JOIN reference_items ri ON ri.id = a.reference_id
        WHERE a.person_id = ANY(${ids}::text[]) AND ${appointmentSql(q.cle, ctx.day)}
        ORDER BY ri.sort_order, ri.code, a.start_date, a.id`;
      const held = Map.groupBy(rows, (r) => r.id);
      return ({ id }) =>
        (held.get(id) ?? [])
          .map((a) => `${a.label}${a.startDate ? `, depuis le ${formatDate(a.startDate)}` : ""}`)
          .join(" ; ");
    }
    case "contresigner":
      return () => "Dossier signé";
    default:
      return arrival;
  }
}

/** The people a figure counts, by name, and the trend to go back to. */
export async function figurePeople(
  db: DbOrTx,
  actor: Actor,
  q: FigureQuery,
  today: Date = toParisDay(),
): Promise<{ title: string; people: FigurePerson[]; evolution: string | null }> {
  authorize(actor, "dashboard.dlus.read");
  const ctx = await figureContext(db, [q], today);
  const [rows, reference] = await Promise.all([
    db.$queryRaw<ListedPerson[]>`
      SELECT p.id, p.ref, p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS name,
        p.status::text AS status, p.archived_at IS NOT NULL AS archived,
        p.entry_date AS "entryDate", p.left_at AS "leftAt"
      FROM persons p
      WHERE ${countedSql(q, actor, ctx)}
      ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)),
        binivol_normalize(p.first_name), p.id`,
    q.voir === "nomination" && q.cle !== null
      ? db.referenceItem.findUnique({ where: { code: q.cle }, select: { label: true } })
      : null,
  ]);
  const detail = await detailsOf(db, actor, q, ctx, rows);
  return {
    title: figureTitle(q, ctx, reference?.label),
    evolution: namedTrend(q.evolution, ctx.indicators),
    people: rows.map((p) => ({
      ref: p.ref,
      name: p.name,
      status: p.status,
      archived: p.archived,
      detail: detail(p),
    })),
  };
}
