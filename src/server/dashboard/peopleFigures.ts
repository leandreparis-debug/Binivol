import { Prisma } from "@/generated/prisma/client";
import type { LeftReason } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/dates";
import type { DashboardIndicator } from "@/lib/indicators";
import { parisMidnight } from "../import/values";
import { addMonthsUtc } from "../reference";
import { periodRange, rangeMonths, type DayRange } from "../services/missionActivity";
import {
  ARRIVAL_ACTIVITIES,
  ARRIVAL_ACTIVITY_LABELS,
  ARRIVAL_PERIOD_LABELS,
  ARRIVAL_PERIODS,
  cohortQuarters,
  type ArrivalActivity,
  type ArrivalPeriod,
  type Quarter,
} from "./aggregates";
import { expiringSql, indicatorPastSql, indicatorSql, presentSql } from "./indicators";

/**
 * The figures of « Effectifs » that open their own list
 * (`/chiffres/liste?voir=…`). Each one is **one SQL condition on `persons p`**,
 * used by the count and by the list, so that they always agree. The caller
 * adds the visibility of the actor (`../services/peopleFigures.ts`).
 */

export const PEOPLE_FIGURES = [
  "expire",
  "evolution",
  "arrivees",
  "departs",
  "anciennete",
  "fidelisation",
  "integration",
  "nomination",
  "contresigner",
  "entree-inconnue",
] as const;
export type PeopleFigure = (typeof PEOPLE_FIGURES)[number];

export interface FigureQuery {
  voir: PeopleFigure;
  periode: ArrivalPeriod;
  /** « 2026-11 »: one month of the period (arrivals, departures, trend). */
  mois: string | null;
  /**
   * What the figure is about: an indicator or « effectif » (`expire`,
   * `evolution`), an activity (`arrivees`), a reason (`departs`), a band
   * (`anciennete`), « 2025-T3 », « 2025-T3-restes » or « restes »
   * (`fidelisation`), « closes » (`integration`), a function (`nomination`).
   * Null: everybody, or the first indicator. An unknown one lists nobody.
   */
  cle: string | null;
  /** The trend shown on the page, for the way back. It changes nothing to the list. */
  evolution: string | null;
}

const KEY = /^[A-Za-z0-9_-]{1,40}$/;

/** Reads the address of a list. Missing or unknown `voir`: the arrivals. */
export function parseFigureQuery(raw: Record<string, string | string[] | undefined>): FigureQuery {
  const first = (name: string) => [raw[name]].flat()[0];
  const matching = (name: string, pattern: RegExp) => {
    const value = first(name);
    return value !== undefined && pattern.test(value) ? value : null;
  };
  return {
    voir: PEOPLE_FIGURES.find((f) => f === first("voir")) ?? "arrivees",
    periode: ARRIVAL_PERIODS.find((p) => p === first("periode")) ?? "12mois",
    mois: matching("mois", /^\d{4}-(0[1-9]|1[0-2])$/),
    cle: matching("cle", KEY),
    evolution: matching("evolution", KEY),
  };
}

/** The address of the list behind a figure. */
export function figureHref({ voir, periode, mois, cle, evolution }: FigureQuery): string {
  const params = new URLSearchParams({ voir, periode });
  if (mois) params.set("mois", mois);
  if (cle) params.set("cle", cle);
  if (evolution) params.set("evolution", evolution);
  return `/chiffres/liste?${params.toString()}`;
}

/** Everybody in the unit (`presentSql`), whatever her trainings: a choice of the trend. */
export const STRENGTH_KEY = "effectif";

/**
 * Departures by reason. An exclusion and a death are counted in the last group
 * only, and never named.
 */
export const REASON_GROUPS: readonly {
  key: string;
  label: string;
  /** Null: every other reason, and none. */
  reason: LeftReason | null;
}[] = [
  { key: "demenagement", label: "Déménagement", reason: "MOVED" },
  { key: "disponibilite", label: "Disponibilité", reason: "AVAILABILITY" },
  { key: "personnel", label: "Raisons personnelles", reason: "PERSONAL" },
  { key: "mutation", label: "Mutation", reason: "TRANSFER" },
  { key: "autre", label: "Autre ou non renseigné", reason: null },
];

/** Full years since the entry, `[from, to)`. No `from`: the date is unknown. */
export const SENIORITY_BANDS: readonly {
  key: string;
  label: string;
  from: number | null;
  to: number | null;
}[] = [
  { key: "moins-1", label: "< 1 an", from: 0, to: 1 },
  { key: "1-3", label: "1 à 3 ans", from: 1, to: 3 },
  { key: "3-5", label: "3 à 5 ans", from: 3, to: 5 },
  { key: "5-10", label: "5 à 10 ans", from: 5, to: 10 },
  { key: "10-plus", label: "10 ans et plus", from: 10, to: null },
  { key: "inconnue", label: "Date inconnue", from: null, to: null },
];

/** End of the key of those who stayed a year; alone, it is the total. */
export const STAYED = "restes";
/** Every candidacy closed, abandoned ones included. */
export const CLOSED = "closes";

/** What the conditions need to know, read once (`figureContext`). */
export interface FigureContext {
  day: Date;
  alertDays: number;
  indicators: readonly DashboardIndicator[];
  /** People whose signed dossier waits (the dossier tables are read by their own module only). */
  toCountersign: readonly string[];
  /** The people arrived in the period of the query, by activity. */
  activities: ReadonlyMap<ArrivalActivity, readonly string[]>;
}

const NOBODY = Prisma.sql`FALSE`;
const EVERYBODY = Prisma.sql`TRUE`;
const ACTIVE = Prisma.sql`(p.status = 'ACTIVE'::"PersonStatus" AND p.archived_at IS NULL)`;
/** She was a volunteer: archived people count, candidates never. */
const VOLUNTEER = Prisma.sql`p.status <> 'CANDIDATE'::"PersonStatus"`;

/** The days of the period, or of one of its months; null for a month outside it. */
export function figureRange(q: FigureQuery, day: Date): DayRange | null {
  const range = periodRange(q.periode, day);
  if (q.mois === null) return range;
  return rangeMonths(range, day).find((m) => m.month === q.mois)?.range ?? null;
}

/**
 * The day of a point of the trend: today for the current month (or none), the
 * last day of the 11 months before, and the same day a year ago for the
 * twelfth. Null for any other month.
 */
export function trendDay(mois: string | null, day: Date): Date | null {
  if (mois === null) return day;
  const [year = 0, month = 0] = mois.split("-").map(Number);
  const ago = (day.getUTCFullYear() - year) * 12 + day.getUTCMonth() + 1 - month;
  if (ago === 0) return day;
  if (ago === 12) return addMonthsUtc(day, -12);
  return ago > 0 && ago < 12 ? new Date(Date.UTC(year, month, 0)) : null;
}

/** The indicators that have a past: a registration is replaced by its result. */
export const trendIndicators = (indicators: readonly DashboardIndicator[]) =>
  indicators.filter((i) => i.kind === "valid");

/** What the trend can show, the first one by default. */
export const trendChoices = (indicators: readonly DashboardIndicator[]) => [
  ...trendIndicators(indicators).map(({ key, label }) => ({ key, label })),
  { key: STRENGTH_KEY, label: "Effectif" },
];

/** The trend an address has to name: null for the first one, and for an unknown one. */
export function namedTrend(
  wanted: string | null | undefined,
  indicators: readonly DashboardIndicator[],
): string | null {
  const [, ...others] = trendChoices(indicators);
  return others.find((c) => c.key === wanted)?.key ?? null;
}

/** The indicator of `cle`, the first one without key. */
export function figureIndicator(
  cle: string | null,
  indicators: readonly DashboardIndicator[],
): DashboardIndicator | undefined {
  const choices = trendIndicators(indicators);
  return cle === null ? choices[0] : choices.find((i) => i.key === cle);
}

const inRange = (column: Prisma.Sql, { from, to }: DayRange) =>
  Prisma.sql`(${column} >= ${from}::date AND ${column} < ${to}::date)`;

function trendSql(q: FigureQuery, ctx: FigureContext): Prisma.Sql {
  const day = trendDay(q.mois, ctx.day);
  if (!day) return NOBODY;
  if (q.cle === STRENGTH_KEY) return presentSql(day);
  const def = figureIndicator(q.cle, ctx.indicators);
  if (!def) return NOBODY;
  // Today is the card, with the real statuses.
  return day.getTime() === ctx.day.getTime()
    ? Prisma.sql`(p.archived_at IS NULL AND ${indicatorSql(def, day)})`
    : indicatorPastSql(def, day);
}

function reasonSql(cle: string | null): Prisma.Sql {
  if (cle === null) return EVERYBODY;
  const group = REASON_GROUPS.find((g) => g.key === cle);
  if (!group) return NOBODY;
  if (group.reason) return Prisma.sql`p.left_reason::text = ${group.reason}`;
  const named = REASON_GROUPS.flatMap((g) => g.reason ?? []);
  return Prisma.sql`(p.left_reason IS NULL OR NOT p.left_reason::text = ANY(${named}::text[]))`;
}

/** The anniversary day opens the next band. */
function senioritySql(cle: string | null, day: Date): Prisma.Sql {
  if (cle === null) return EVERYBODY;
  const band = SENIORITY_BANDS.find((b) => b.key === cle);
  if (!band) return NOBODY;
  if (band.from === null) return Prisma.sql`p.entry_date IS NULL`;
  const reached = (years: number) =>
    Prisma.sql`(p.entry_date + make_interval(years => ${years}::int) <= ${day}::date)`;
  const above = band.from === 0 ? EVERYBODY : reached(band.from);
  const below = band.to === null ? EVERYBODY : Prisma.sql`NOT ${reached(band.to)}`;
  return Prisma.sql`(p.entry_date IS NOT NULL AND ${above} AND ${below})`;
}

function cohortOf(cle: string | null, day: Date): { quarters: Quarter[]; stayed: boolean } {
  const quarters = cohortQuarters(day);
  if (cle === null || cle === STAYED) return { quarters, stayed: cle === STAYED };
  const stayed = cle.endsWith(`-${STAYED}`);
  const key = stayed ? cle.slice(0, -STAYED.length - 1) : cle;
  return { quarters: quarters.filter((q) => q.key === key), stayed };
}

/** Entered in the quarter; stayed = not left before the day her first year was over. */
function cohortSql(cle: string | null, day: Date): Prisma.Sql {
  const { quarters, stayed } = cohortOf(cle, day);
  const [first, last] = [quarters[0], quarters.at(-1)];
  if (!first || !last) return NOBODY;
  const kept = stayed
    ? Prisma.sql`(p.left_at IS NULL OR p.left_at >= p.entry_date + interval '12 months')`
    : EVERYBODY;
  return Prisma.sql`(${VOLUNTEER}
    AND ${inRange(Prisma.sql`p.entry_date`, { from: first.start, to: last.end })} AND ${kept})`;
}

/** Condition on `candidacies c`: closed in the range, days in Paris. */
export function closedSql(cle: string | null, { from, to }: DayRange): Prisma.Sql {
  const stages = cle === null ? ["DONE"] : cle === CLOSED ? ["DONE", "ABANDONED"] : [];
  return Prisma.sql`(c.stage::text = ANY(${stages}::text[])
    AND c.closed_at >= ${parisMidnight(from)} AND c.closed_at < ${parisMidnight(to)})`;
}

/** Condition on `appointments a` and `reference_items ri`: running on the day. */
export function appointmentSql(cle: string | null, day: Date): Prisma.Sql {
  return Prisma.sql`(a.cancelled_at IS NULL
    AND (a.start_date IS NULL OR a.start_date <= ${day}::date)
    AND (a.end_date IS NULL OR a.end_date >= ${day}::date)
    AND ${cle === null ? EVERYBODY : Prisma.sql`ri.code = ${cle}`})`;
}

/** Who a figure counts: the condition on `persons p`, without the visibility. */
export function figureSql(q: FigureQuery, ctx: FigureContext): Prisma.Sql {
  const { day } = ctx;
  switch (q.voir) {
    case "expire": {
      const def = figureIndicator(q.cle, ctx.indicators);
      return def
        ? Prisma.sql`(p.archived_at IS NULL AND ${expiringSql(def, day, ctx.alertDays)})`
        : NOBODY;
    }
    case "evolution":
      return trendSql(q, ctx);
    case "arrivees": {
      const range = figureRange(q, day);
      if (!range) return NOBODY;
      const ids = ctx.activities.get(q.cle as ArrivalActivity) ?? [];
      const activity = q.cle === null ? EVERYBODY : Prisma.sql`p.id = ANY(${[...ids]}::text[])`;
      return Prisma.sql`(${VOLUNTEER} AND ${inRange(Prisma.sql`p.entry_date`, range)}
        AND ${activity})`;
    }
    case "departs": {
      const range = figureRange(q, day);
      if (!range) return NOBODY;
      return Prisma.sql`(${VOLUNTEER} AND ${inRange(Prisma.sql`p.left_at`, range)}
        AND ${reasonSql(q.cle)})`;
    }
    case "anciennete":
      return Prisma.sql`(${ACTIVE} AND ${senioritySql(q.cle, day)})`;
    case "fidelisation":
      return cohortSql(q.cle, day);
    case "integration": {
      const range = figureRange(q, day);
      if (!range) return NOBODY;
      return Prisma.sql`EXISTS (
        SELECT 1 FROM candidacies c WHERE c.person_id = p.id AND ${closedSql(q.cle, range)})`;
    }
    case "nomination":
      return Prisma.sql`(p.status::text IN ('ACTIVE', 'PAUSED') AND p.archived_at IS NULL
        AND EXISTS (
          SELECT 1 FROM appointments a JOIN reference_items ri ON ri.id = a.reference_id
          WHERE a.person_id = p.id AND ${appointmentSql(q.cle, day)}))`;
    case "contresigner":
      return Prisma.sql`(p.archived_at IS NULL
        AND p.id = ANY(${[...ctx.toCountersign]}::text[]))`;
    case "entree-inconnue":
      return Prisma.sql`(${ACTIVE} AND p.entry_date IS NULL)`;
  }
}

export const UNKNOWN_LIST = "Liste inconnue";
export const OUTSIDE_PERIOD = "Hors de cette période";

/**
 * The title of a list. An unknown key and a month outside the period say so:
 * their empty list is not a figure of zero. `functionLabel`: the function of
 * `cle`, for `nomination`.
 */
export function figureTitle(
  q: FigureQuery,
  ctx: Pick<FigureContext, "day" | "alertDays" | "indicators">,
  functionLabel?: string,
): string {
  /** « Départs, Mutation »: nothing more without a key. */
  const about = (title: string, label: string | undefined) =>
    q.cle === null ? title : label === undefined ? UNKNOWN_LIST : `${title}, ${label}`;
  const labelOf = (items: readonly { key: string; label: string }[]) =>
    items.find((i) => i.key === q.cle)?.label;
  const during = (title: string) => {
    if (title === UNKNOWN_LIST) return title;
    if (q.mois === null) return `${title}, ${ARRIVAL_PERIOD_LABELS[q.periode].toLowerCase()}`;
    const months = rangeMonths(periodRange(q.periode, ctx.day), ctx.day);
    const month = months.find((m) => m.month === q.mois);
    return month ? `${title}, ${month.label}` : OUTSIDE_PERIOD;
  };
  switch (q.voir) {
    case "expire": {
      const def = figureIndicator(q.cle, ctx.indicators);
      return def ? `${def.label} : expirent sous ${String(ctx.alertDays)} jours` : UNKNOWN_LIST;
    }
    case "evolution": {
      const label =
        q.cle === STRENGTH_KEY ? "Effectif" : figureIndicator(q.cle, ctx.indicators)?.label;
      if (label === undefined) return UNKNOWN_LIST;
      const day = trendDay(q.mois, ctx.day);
      return day ? `${label} le ${formatDate(day)}` : OUTSIDE_PERIOD;
    }
    case "arrivees": {
      const activity = ARRIVAL_ACTIVITIES.find((a) => a === q.cle);
      return during(about("Arrivées", activity && ARRIVAL_ACTIVITY_LABELS[activity]));
    }
    case "departs":
      return during(about("Départs", labelOf(REASON_GROUPS)));
    case "anciennete":
      return about("Ancienneté", labelOf(SENIORITY_BANDS));
    case "fidelisation": {
      const { quarters, stayed } = cohortOf(q.cle, ctx.day);
      const title = stayed ? "Restés un an" : "Fidélisation";
      if (q.cle === null || q.cle === STAYED) return title;
      return quarters[0] ? `${title}, arrivées ${quarters[0].label}` : UNKNOWN_LIST;
    }
    case "integration":
      return during(
        q.cle === null
          ? "Intégrations"
          : q.cle === CLOSED
            ? "Candidatures terminées"
            : UNKNOWN_LIST,
      );
    case "nomination":
      return about("Nominations en cours", functionLabel);
    case "contresigner":
      return "Dossiers à contresigner";
    case "entree-inconnue":
      return "Sans date d'arrivée";
  }
}
