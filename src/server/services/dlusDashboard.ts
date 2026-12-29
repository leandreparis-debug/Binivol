import { Prisma } from "@/generated/prisma/client";
import type { CandidacyStage, PersonStatus } from "@/generated/prisma/enums";
import { formatDate, toParisDay } from "@/lib/dates";
import type { DashboardIndicator } from "@/lib/indicators";
import { OPEN_STAGES } from "../candidacy/machine";
import {
  ARRIVAL_ACTIVITIES,
  ARRIVAL_ACTIVITY_LABELS,
  cohortQuarters,
  median,
  periodMonths,
  recruitmentFunnel,
  type ArrivalPeriod,
} from "../dashboard/aggregates";
import { detailSql } from "../dashboard/indicators";
import {
  CLOSED,
  REASON_GROUPS,
  SENIORITY_BANDS,
  STAYED,
  trendDay,
  namedTrend,
  trendChoices,
  type FigureQuery,
} from "../dashboard/peopleFigures";
import type { DbOrTx } from "../db";
import { authorize, personPageAccess } from "../policy/can";
import { loadPersonFactsMany } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql, type VisibilityContext } from "../policy/visibility";
import { numericSettings } from "../settings";
import { directoryConditions, directoryQuerySchema, type DirectoryQuery } from "./directory";
import { periodRange, rangeMonths } from "./missionActivity";
import {
  closedCandidacies,
  countFigures,
  figureContext,
  integrationDays,
  type Figure,
  type PeopleContext,
} from "./peopleFigures";

/**
 * « Effectifs » (/chiffres, docs/tableaux-de-bord.md): the strength of the
 * unit, arrivals and departures, integration, retention, seniority and
 * appointments, for every account. Everything is counted in SQL after
 * `visibleSql()`, without any sensitive data, and **every figure opens the
 * list of the people it counts**: the cards with the directory's own
 * conditions (`directoryConditions`), the others with `figureSql()`
 * (`/chiffres/liste`), the candidates with the board of `/parcours/candidats`.
 */

export type { Figure } from "./peopleFigures";

export interface LabelledFigure extends Figure {
  key: string;
  label: string;
}

export interface IndicatorFigure extends LabelledFigure {
  /**
   * The people counted a year ago, and the difference with those of today who
   * have an entry date: the past never counts the others. Null for a registration.
   */
  past: (Figure & { variation: number; since: string }) | null;
  /** Counted today, but losing it within the alert window; null for a registration. */
  expiring: Figure | null;
  /** « dont PSE2 : n » when the reference list has the detail codes. */
  detail: { label: string; count: number } | null;
}

/** The statuses of the volunteers there, each with its card. */
export const STATUS_CARDS = ["ACTIVE", "PAUSED", "SUSPENDED"] as const satisfies PersonStatus[];

export interface MonthFigure {
  /** « 2026-11 ». */
  month: string;
  /** « nov. 2026 ». */
  label: string;
  current: boolean;
}

/** 12 points: the last day of the 11 months before, then today. */
export interface TrendZone {
  /** The indicator shown, or « effectif ». */
  key: string;
  label: string;
  choices: { key: string; label: string }[];
  months: (MonthFigure & Figure)[];
}

/** A month not started has no list. */
export type FlowFigure = Figure | { value: 0; href: null };

export interface FlowsZone {
  period: ArrivalPeriod;
  /** 12 months, those to come included (at zero). */
  months: (MonthFigure & { arrivals: FlowFigure; departures: FlowFigure; balance: number })[];
  arrivals: Figure;
  departures: Figure;
  balance: number;
  reasons: LabelledFigure[];
  byActivity: LabelledFigure[];
}

export interface IntegrationZone {
  /** Median days from the first contact to « bénévole », over the period. */
  medianDays: number | null;
  /** Done / (done + abandoned), candidacies closed in the period, in %. */
  successRate: number | null;
  /** The people behind these two figures. */
  done: Figure;
  closed: Figure;
  /** Open candidacies now, and the average days spent at each stage. */
  funnel: (Figure & { stage: CandidacyStage; averageDays: number | null })[];
  overdue: Figure;
  toCountersign: Figure;
}

interface Retention {
  entered: Figure;
  retained: Figure;
  /** Percentage, rounded; null when nobody entered. */
  rate: number | null;
}

export interface RetentionZone {
  cohorts: (Retention & { key: string; label: string })[];
  /** « Restés un an », all the quarters together. */
  total: Retention;
}

export interface DlusDashboard {
  /** The delay of « expirent bientôt », in days. */
  alertDays: number;
  statuses: (Figure & { status: PersonStatus })[];
  indicators: IndicatorFigure[];
  evolution: TrendZone;
  flows: FlowsZone;
  integration: IntegrationZone;
  retention: RetentionZone;
  seniority: LabelledFigure[];
  /** Appointments running, by function. */
  appointments: LabelledFigure[];
  /** Active people counted today, but not in the past. */
  withoutEntryDate: Figure;
}

export type EnrolmentStatus = "REGISTERED" | "CONFIRMED";

export const ENROLMENT_STATUS_LABELS: Record<EnrolmentStatus, string> = {
  REGISTERED: "Inscrit",
  CONFIRMED: "Confirmé",
};

export interface RecentEnrolment {
  id: string;
  at: Date;
  person: { name: string; ref: string | null };
  training: string;
  sessionDate: Date | null;
  status: EnrolmentStatus;
}

const DEFAULT_QUERY = directoryQuerySchema.parse({});

/** What a figure counts. The state of the page is added to every one (`Count`). */
type Question = Omit<FigureQuery, "periode" | "evolution">;
const ask = (voir: Question["voir"], rest: Partial<Omit<Question, "voir">> = {}): Question => ({
  voir,
  mois: null,
  cle: null,
  ...rest,
});

const percent = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 100);

/**
 * Reads several figures at once: one per question, in the same order. Every
 * link keeps the period and the trend of the page, even where they change nothing.
 */
type Count = <const T extends readonly Question[]>(
  queries: T,
) => Promise<{ -readonly [K in keyof T]: Figure }>;

/** Each item with its figure. */
async function counted<T extends object>(
  count: Count,
  items: readonly T[],
  question: (item: T) => Question,
): Promise<(T & Figure)[]> {
  const figures = await count(items.map(question));
  return items.flatMap((item, i) => {
    const figure = figures[i];
    return figure ? [{ ...item, ...figure }] : [];
  });
}

/** Finds the figure of a question among those asked in one read. */
function figuresOf(questions: readonly Question[], figures: readonly Figure[]) {
  const key = ({ voir, mois, cle }: Question) => [voir, mois, cle].join("|");
  const byKey = new Map(questions.map((q, i) => [key(q), figures[i]]));
  return (...question: Parameters<typeof ask>): Figure => {
    const figure = byKey.get(key(ask(...question)));
    if (!figure) throw new Error(`not asked: ${question[0]}`);
    return figure;
  };
}

/** The conditions of the directory for this filter: same people, same total. */
const directorySql = (actor: Actor, query: Partial<DirectoryQuery>, ctx: PeopleContext) =>
  Prisma.join(directoryConditions(actor, { ...DEFAULT_QUERY, ...query }, ctx), " AND ");

async function statusFigures(db: DbOrTx, actor: Actor, ctx: PeopleContext) {
  return Promise.all(
    STATUS_CARDS.map(async (status) => {
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM persons p
        WHERE ${directorySql(actor, { statut: [status] }, ctx)}`;
      return { status, value: row?.n ?? 0, href: `/benevoles?statut=${status}` };
    }),
  );
}

async function indicatorFigure(
  db: DbOrTx,
  actor: Actor,
  def: DashboardIndicator,
  ctx: PeopleContext,
  knownCodes: ReadonlySet<string>,
  count: Count,
): Promise<IndicatorFigure> {
  const listed = directorySql(actor, { indicateur: def.key }, ctx);
  const detail = def.detail?.codes.every((c) => knownCodes.has(c)) ? detailSql(def, ctx.day) : null;
  // The same day a year ago: the month before those of the trend.
  const yearAgo = `${String(ctx.day.getUTCFullYear() - 1)}-${ctx.day.toISOString().slice(5, 7)}`;
  const [[row], over] = await Promise.all([
    db.$queryRaw<{ value: number; dated: number; detail: number }[]>`
      SELECT count(*)::int AS value,
        count(p.entry_date)::int AS dated,
        count(*) FILTER (WHERE ${detail ?? Prisma.sql`FALSE`})::int AS detail
      FROM persons p WHERE ${listed}`,
    def.kind === "valid"
      ? count([ask("evolution", { cle: def.key, mois: yearAgo }), ask("expire", { cle: def.key })])
      : null,
  ]);
  const value = row?.value ?? 0;
  return {
    key: def.key,
    label: def.label,
    value,
    href: `/benevoles?indicateur=${def.key}`,
    past: over && {
      ...over[0],
      variation: (row?.dated ?? 0) - over[0].value,
      since: formatDate(trendDay(yearAgo, ctx.day)),
    },
    expiring: over?.[1] ?? null,
    detail: detail && def.detail ? { label: def.detail.label, count: row?.detail ?? 0 } : null,
  };
}

/** The trend of the wanted choice, the first one when it is unknown. */
async function trend(
  wanted: string | undefined,
  ctx: PeopleContext,
  count: Count,
): Promise<TrendZone> {
  const choices = trendChoices(ctx.indicators);
  const chosen = choices.find((c) => c.key === wanted) ?? choices[0];
  if (!chosen) throw new Error("the trend always has a choice");
  const months = rangeMonths(periodRange("12mois", ctx.day), ctx.day);
  return {
    ...chosen,
    choices,
    months: await counted(
      count,
      months.map(({ month, label, current }) => ({ month, label, current })),
      ({ month }) => ask("evolution", { cle: chosen.key, mois: month }),
    ),
  };
}

/** The latest registrations of people the actor sees; not the requests, nor a cancelled date. */
async function recentEnrolments(
  db: DbOrTx,
  actor: Actor,
  ctx: VisibilityContext,
  limit: number,
): Promise<RecentEnrolment[]> {
  const visible = visibleSql(actor, "training.read", ctx);
  const records = await db.$queryRaw<
    {
      id: string;
      at: Date;
      person_id: string;
      session_id: string | null;
      label: string;
      session_date: Date | null;
      confirmed: boolean;
    }[]
  >`
      SELECT tr.id, tr.created_at AS at, tr.person_id, tr.session_id, ri.label,
        ts.start_date AS session_date,
        EXISTS (
          SELECT 1 FROM training_wishes w
          WHERE w.person_id = tr.person_id AND w.session_id = tr.session_id
            AND w.status = 'SCHEDULED'::"TrainingWishStatus"
        ) AS confirmed
      FROM training_records tr
      JOIN reference_items ri ON ri.id = tr.reference_id
      JOIN persons p ON p.id = tr.person_id
      LEFT JOIN training_sessions ts ON ts.id = tr.session_id
      WHERE tr.result = 'REGISTERED'::"TrainingResult" AND tr.cancelled_at IS NULL
        AND p.archived_at IS NULL AND ${visible}
        AND ts.cancelled_at IS NULL
      ORDER BY tr.created_at DESC, tr.id
      LIMIT ${limit}`;
  const rows = records.map((r) => ({
    id: r.id,
    at: r.at,
    personId: r.person_id,
    training: r.label,
    sessionDate: r.session_date,
    status: r.confirmed ? ("CONFIRMED" as const) : ("REGISTERED" as const),
  }));
  const ids = [...new Set(rows.map((r) => r.personId))];
  const [people, facts] = await Promise.all([
    db.person.findMany({
      where: { id: { in: ids } },
      select: { id: true, ref: true, firstName: true, lastName: true, usageName: true },
    }),
    loadPersonFactsMany(db, ids, ctx.day, ctx.newVolunteerMonths),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  return rows.map((r) => {
    const p = byId.get(r.personId);
    const f = facts.get(r.personId);
    return {
      id: r.id,
      at: r.at,
      person: {
        name: p ? `${p.firstName} ${(p.usageName ?? p.lastName).toLocaleUpperCase("fr-FR")}` : "—",
        ref: p && f && personPageAccess(actor, f) !== null ? p.ref : null,
      },
      training: r.training,
      sessionDate: r.sessionDate,
      status: r.status,
    };
  });
}

/** Arrivals and departures of the period: by month, by reason and by activity. */
async function flows(period: ArrivalPeriod, day: Date, count: Count): Promise<FlowsZone> {
  const activities = ARRIVAL_ACTIVITIES.map((key) => ({
    key,
    label: ARRIVAL_ACTIVITY_LABELS[key],
  }));
  const calendar = periodMonths(period, day).flatMap(({ start, end }) =>
    rangeMonths({ from: start, to: end }, day),
  );
  const started = calendar.filter((m) => m.range.from <= day);
  // One read for the whole zone.
  const questions = [
    ask("arrivees"),
    ask("departs"),
    ...started.map(({ month }) => ask("arrivees", { mois: month })),
    ...started.map(({ month }) => ask("departs", { mois: month })),
    ...REASON_GROUPS.map(({ key }) => ask("departs", { cle: key })),
    ...activities.map(({ key }) => ask("arrivees", { cle: key })),
  ];
  const figureOf = figuresOf(questions, await count(questions));
  const arrivals = figureOf("arrivees");
  const departures = figureOf("departs");
  const months = calendar.map(({ month, label, current, range }) => {
    const of = (voir: "arrivees" | "departs"): FlowFigure =>
      range.from <= day ? figureOf(voir, { mois: month }) : { value: 0, href: null };
    const [arrived, left] = [of("arrivees"), of("departs")];
    const balance = arrived.value - left.value;
    return { month, label, current, arrivals: arrived, departures: left, balance };
  });
  return {
    period,
    months,
    arrivals,
    departures,
    balance: arrivals.value - departures.value,
    reasons: REASON_GROUPS.map(({ key, label }) => ({
      key,
      label,
      ...figureOf("departs", { cle: key }),
    })),
    byActivity: activities.map((a) => ({ ...a, ...figureOf("arrivees", { cle: a.key }) })),
  };
}

/** Closed candidacies of the period, and the open ones now. */
async function integration(
  db: DbOrTx,
  actor: Actor,
  period: ArrivalPeriod,
  ctx: PeopleContext,
  count: Count,
): Promise<IntegrationZone> {
  const every = ask("integration", { cle: CLOSED });
  const present = Prisma.sql`(${visibleSql(actor, "candidacy.manage", ctx)}
    AND p.archived_at IS NULL)`;
  const [[done, closed, toCountersign], ended, candidacies, [late]] = await Promise.all([
    count([{ ...every, cle: null }, every, ask("contresigner")]),
    closedCandidacies(db, actor, { ...every, periode: period, evolution: null }, ctx),
    db.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM candidacies c JOIN persons p ON p.id = c.person_id WHERE ${present}`.then(
      (rows) =>
        db.candidacy.findMany({
          where: { id: { in: rows.map((r) => r.id) } },
          select: {
            stage: true,
            createdAt: true,
            closedAt: true,
            events: { select: { at: true, toStage: true } },
          },
        }),
    ),
    db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM candidacies c JOIN persons p ON p.id = c.person_id
        WHERE ${present} AND c.closed_at IS NULL AND c.follow_up_at < ${ctx.day}::date`,
  ]);
  const succeeded = ended.filter((c) => c.stage === "DONE");
  return {
    medianDays: median(succeeded.map(integrationDays)),
    successRate: percent(succeeded.length, ended.length),
    done,
    closed,
    funnel: recruitmentFunnel(candidacies, OPEN_STAGES, ctx.day).map(
      ({ stage, count: value, averageDays }) => ({
        stage,
        value,
        averageDays,
        href: `/parcours/candidats?responsable=tous&etape=${stage}`,
      }),
    ),
    overdue: { value: late?.n ?? 0, href: "/parcours/candidats?responsable=tous&retard=1" },
    toCountersign,
  };
}

/** Who stayed a year, by quarter of arrival. */
async function retention(day: Date, count: Count): Promise<RetentionZone> {
  const quarters = cohortQuarters(day);
  const keys = [null, STAYED, ...quarters.flatMap(({ key }) => [key, `${key}-${STAYED}`])];
  const questions = keys.map((cle) => ask("fidelisation", { cle }));
  const figureOf = figuresOf(questions, await count(questions));
  const rated = (all: string | null, stayed: string): Retention => {
    const entered = figureOf("fidelisation", { cle: all });
    const retained = figureOf("fidelisation", { cle: stayed });
    return { entered, retained, rate: percent(retained.value, entered.value) };
  };
  return {
    cohorts: quarters.map(({ key, label }) => ({ key, label, ...rated(key, `${key}-${STAYED}`) })),
    total: rated(null, STAYED),
  };
}

/** The whole page (`dashboard.dlus.read`). `evolution`: the choice of the trend. */
export async function dlusDashboard(
  db: DbOrTx,
  actor: Actor,
  options: { day?: Date; period?: ArrivalPeriod; evolution?: string } = {},
): Promise<DlusDashboard> {
  authorize(actor, "dashboard.dlus.read");
  const day = options.day ?? toParisDay();
  const period = options.period ?? "12mois";
  const [ctx, references] = await Promise.all([
    // Everything the zones below may ask.
    figureContext(
      db,
      [ask("contresigner"), ask("arrivees", { cle: ARRIVAL_ACTIVITIES[0] })].map((q) => ({
        ...q,
        periode: period,
        evolution: null,
      })),
      day,
    ),
    db.referenceItem.findMany({
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      select: { code: true, label: true, kind: true, active: true },
    }),
  ]);
  const codes = new Set(references.map((r) => r.code));
  const functions = references.filter((r) => r.kind === "FUNCTION");
  const state = { periode: period, evolution: namedTrend(options.evolution, ctx.indicators) };
  const count = ((queries: readonly Question[]) =>
    countFigures(
      db,
      actor,
      queries.map((q) => ({ ...q, ...state })),
      ctx,
    )) as Count;
  const [statuses, indicators, evolution, flow, joined, kept, seniority, held, [undated]] =
    await Promise.all([
      statusFigures(db, actor, ctx),
      Promise.all(ctx.indicators.map((d) => indicatorFigure(db, actor, d, ctx, codes, count))),
      trend(options.evolution, ctx, count),
      flows(period, day, count),
      integration(db, actor, period, ctx, count),
      retention(day, count),
      counted(
        count,
        SENIORITY_BANDS.map(({ key, label }) => ({ key, label })),
        ({ key }) => ask("anciennete", { cle: key }),
      ),
      counted(
        count,
        functions.map((r) => ({ key: r.code, label: r.label })),
        ({ key }) => ask("nomination", { cle: key }),
      ),
      count([ask("entree-inconnue")]),
    ]);
  const retired = new Set(functions.filter((r) => !r.active).map((r) => r.code));
  return {
    alertDays: ctx.alertDays,
    statuses,
    indicators,
    evolution,
    flows: flow,
    integration: joined,
    retention: kept,
    seniority,
    // A function no longer in use only shows while somebody holds it.
    appointments: held.filter((f) => f.value > 0 || !retired.has(f.key)),
    withoutEntryDate: undated,
  };
}

/**
 * Settings preview (« Aperçu » before saving `DASHBOARD_INDICATORS`): the
 * number each typed definition would give today, with the directory's
 * conditions (`setting.manage`).
 */
export async function previewIndicators(
  db: DbOrTx,
  actor: Actor,
  defs: readonly DashboardIndicator[],
  day: Date = toParisDay(),
): Promise<{ key: string; label: string; value: number }[]> {
  authorize(actor, "setting.manage");
  const settings = await numericSettings(db);
  const ctx = {
    day,
    newVolunteerMonths: settings.newVolunteerMonths,
    alertDays: settings.alertDays,
    indicators: defs,
  };
  return Promise.all(
    defs.map(async (def) => {
      const where = Prisma.join(
        directoryConditions(actor, { ...DEFAULT_QUERY, indicateur: def.key }, ctx),
        " AND ",
      );
      const [row] = await db.$queryRaw<
        { n: bigint }[]
      >`SELECT count(*) AS n FROM persons p WHERE ${where}`;
      return { key: def.key, label: def.label, value: Number(row?.n ?? 0) };
    }),
  );
}

/**
 * The latest enrolments in a training (`/formations?inscriptions=recentes`),
 * newest first. People the actor sees only (`training.read`).
 */
export async function listRecentEnrolments(
  db: DbOrTx,
  actor: Actor,
  limit = 50,
): Promise<RecentEnrolment[]> {
  const settings = await numericSettings(db);
  return recentEnrolments(
    db,
    actor,
    { day: toParisDay(), newVolunteerMonths: settings.newVolunteerMonths },
    limit,
  );
}
