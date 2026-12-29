import type { CandidacyStage } from "@/generated/prisma/enums";
import { addMonthsUtc } from "../reference";

/**
 * Pure aggregates of « Effectifs »: recruitment funnel, quarters of arrival,
 * periods, median and activities. Tested without a database.
 */

const DAY = 86_400_000;

export interface FunnelCandidacy {
  stage: CandidacyStage;
  createdAt: Date;
  closedAt: Date | null;
  /** Stage changes, any order. */
  events: { at: Date; toStage: CandidacyStage }[];
}

export interface FunnelStep {
  stage: CandidacyStage;
  /** Open candidacies currently at this stage. */
  count: number;
  /** Average days spent at this stage (finished passages and the current one), null if none. */
  averageDays: number | null;
}

/**
 * Candidates per open stage and the average time spent at each stage. A
 * passage starts when the candidacy enters the stage (creation for the first
 * one) and ends at the next change (or `day` while it is still there).
 */
export function recruitmentFunnel(
  candidacies: readonly FunnelCandidacy[],
  stages: readonly CandidacyStage[],
  day: Date,
): FunnelStep[] {
  const durations = new Map<CandidacyStage, number[]>();
  const counts = new Map<CandidacyStage, number>();
  for (const c of candidacies) {
    if (c.closedAt === null) counts.set(c.stage, (counts.get(c.stage) ?? 0) + 1);
    const events = [...c.events].sort((a, b) => a.at.getTime() - b.at.getTime());
    // Passages: (stage, from, to).
    let current: CandidacyStage =
      events[0] && events[0].at.getTime() <= c.createdAt.getTime()
        ? events[0].toStage
        : "FIRST_CONTACT";
    let since = c.createdAt;
    for (const e of events) {
      if (e.at.getTime() <= c.createdAt.getTime()) continue;
      const list = durations.get(current) ?? [];
      list.push((e.at.getTime() - since.getTime()) / DAY);
      durations.set(current, list);
      current = e.toStage;
      since = e.at;
    }
    if (c.closedAt === null) {
      const list = durations.get(current) ?? [];
      list.push((day.getTime() - since.getTime()) / DAY);
      durations.set(current, list);
    }
  }
  return stages.map((stage) => {
    const list = durations.get(stage) ?? [];
    return {
      stage,
      count: counts.get(stage) ?? 0,
      averageDays:
        list.length === 0
          ? null
          : Math.round(list.reduce((s, v) => s + Math.max(0, v), 0) / list.length),
    };
  });
}

const quarterOf = (d: Date) => Math.floor(d.getUTCMonth() / 3);

export interface Quarter {
  /** « 2025-T1 ». */
  key: string;
  /** « T1 2025 ». */
  label: string;
  /** [start, end) */
  start: Date;
  end: Date;
}

/** The last `count` quarters whose every entry is at least 12 months old, oldest first. */
export function cohortQuarters(day: Date, count = 8): Quarter[] {
  const limit = addMonthsUtc(day, -12);
  const running = quarterOf(limit);
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(Date.UTC(limit.getUTCFullYear(), (running - count + i) * 3, 1));
    const year = String(start.getUTCFullYear());
    const name = `T${String(quarterOf(start) + 1)}`;
    return {
      key: `${year}-${name}`,
      label: `${name} ${year}`,
      start,
      end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 1)),
    };
  });
}

// ---------------------------------------------------------------------------
// Periods, median, activities
// ---------------------------------------------------------------------------

export const ARRIVAL_PERIODS = ["12mois", "annee", "precedente"] as const;
export type ArrivalPeriod = (typeof ARRIVAL_PERIODS)[number];

export const ARRIVAL_PERIOD_LABELS: Record<ArrivalPeriod, string> = {
  "12mois": "12 mois glissants",
  annee: "Année civile",
  precedente: "Année précédente",
};

/** The 12 months of a period: rolling (ending with the current month), this year, last year. */
export function periodMonths(period: ArrivalPeriod, day: Date): { start: Date; end: Date }[] {
  const year = day.getUTCFullYear();
  const first =
    period === "12mois"
      ? new Date(Date.UTC(year, day.getUTCMonth() - 11, 1))
      : new Date(Date.UTC(period === "annee" ? year : year - 1, 0, 1));
  return Array.from({ length: 12 }, (_, i) => {
    const start = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1));
    return { start, end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)) };
  });
}

/** Median of a list (null when empty), rounded to the day. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return Math.round(value);
}

export const ARRIVAL_ACTIVITIES = ["secours", "urgence", "formation", "autre"] as const;
export type ArrivalActivity = (typeof ARRIVAL_ACTIVITIES)[number];

export const ARRIVAL_ACTIVITY_LABELS: Record<ArrivalActivity, string> = {
  secours: "Secours",
  urgence: "Urgence",
  formation: "Formation",
  autre: "Autre",
};

/**
 * The activity of a newcomer: her first training with a perimeter (ACTION →
 * secours, LASER → urgence, FORMAT_GP → formation), otherwise the first of
 * her wished activities whose words say it, otherwise « autre ».
 */
export function arrivalActivity(person: {
  firstTrainingPerimeters: readonly string[];
  wishedActivities: readonly string[];
}): ArrivalActivity {
  const fromPerimeter = (p: string): ArrivalActivity | null =>
    p === "ACTION" ? "secours" : p === "LASER" ? "urgence" : p === "FORMAT_GP" ? "formation" : null;
  for (const p of person.firstTrainingPerimeters) {
    const a = fromPerimeter(p);
    if (a) return a;
  }
  for (const label of person.wishedActivities) {
    const l = label.toLowerCase();
    if (l.includes("secour")) return "secours";
    if (l.includes("urgence")) return "urgence";
    if (l.includes("formation")) return "formation";
  }
  return "autre";
}
