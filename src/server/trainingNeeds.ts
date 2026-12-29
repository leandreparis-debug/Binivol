import type { PersonStatus, TrainingResult, TrainingWishStatus } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { trainingState } from "./qualification";
import { addMonthsUtc } from "./reference";

/**
 * Who still has to be registered for a training (« À inscrire »). Pure, and
 * computed on display: nothing is stored, no wish is created. The table of
 * cases in `__tests__/trainingNeeds.test.ts` is the reference of the rule.
 *
 * One line per person and training, with all its reasons. Somebody registered
 * on a date that stands is out, even when the date is past and waits for its
 * result. Days are calendar days at 00:00 UTC (Prisma `@db.Date`).
 */

/** A failure or an absence older than this no longer sends the person back. */
export const RETRY_MONTHS = 12;

export type NeedReason =
  | { kind: "WISH"; at: Date; priority: number; comment: string | null }
  | {
      kind: "FAILED" | "ABSENT" | "DATE_CANCELLED" | "EXPIRED" | "EXPIRING";
      /** Day of the result, of the cancelled date, or last day of validity. */
      at: Date | null;
    }
  | { kind: "NO_DATE" };

export interface NeedRecord {
  result: TrainingResult;
  date: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  session: { startDate: Date; cancelledAt: Date | null } | null;
}

export interface NeedWish {
  id: string;
  status: TrainingWishStatus;
  priority: number;
  comment: string | null;
  createdAt: Date;
}

/** What is known of one training of a person, cancelled lines included. */
export interface NeedTraining {
  referenceId: string;
  referenceActive: boolean;
  records: readonly NeedRecord[];
  wishes: readonly NeedWish[];
}

export interface NeedPerson {
  id: string;
  status: PersonStatus;
  trainings: readonly NeedTraining[];
}

export interface TrainingNeed {
  personId: string;
  referenceId: string;
  /** The open request behind the `WISH` reason, or null. */
  wishId: string | null;
  reasons: NeedReason[];
}

/** Statuses that may be registered. */
export const NEED_STATUSES: readonly PersonStatus[] = ["CANDIDATE", "ACTIVE", "PAUSED"];

/** Results of the same day: the first one counts. */
const RESULT_ORDER: readonly TrainingResult[] = ["PASSED", "TO_CONFIRM", "FAILED", "ABSENT"];

const registrationDay = (r: NeedRecord) => r.session?.startDate ?? r.date;

/**
 * The latest cancelled date the person was registered on, unless something
 * newer replaced it. The line has the same `cancelledAt` as its session; the
 * old version left the line live. A line cancelled on its own is not one.
 */
function cancelledDate(records: readonly NeedRecord[], outcomes: readonly NeedRecord[]) {
  const days = records.flatMap((r) => {
    const at = r.session?.cancelledAt;
    if (!r.session || !at || r.result !== "REGISTERED") return [];
    if (r.cancelledAt !== null && r.cancelledAt.getTime() !== at.getTime()) return [];
    const day = r.session.startDate;
    // Another date may come before the cancelled one: count from the cancellation.
    const since = Math.min(day.getTime(), toParisDay(at).getTime());
    const replaced = outcomes.some((o) =>
      o.date
        ? o.date.getTime() >= since
        : o.result === "PASSED" && o.createdAt.getTime() > at.getTime(),
    );
    return replaced ? [] : [day];
  });
  return days.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
}

function needOf(
  person: NeedPerson,
  training: NeedTraining,
  config: { day: Date; alertDays: number },
): TrainingNeed | null {
  const live = training.records.filter((r) => r.cancelledAt === null);
  // A registration on a cancelled date no longer counts as one.
  const registrations = live.filter((r) => r.result === "REGISTERED" && !r.session?.cancelledAt);
  if (registrations.some((r) => registrationDay(r) !== null)) return null;

  const reasons: NeedReason[] = [];
  const wish = training.wishes.find(
    (w) =>
      w.status === "OPEN" ||
      w.status === "WAITLISTED" ||
      (w.status === "SCHEDULED" && registrations.length === 0),
  );
  if (wish) {
    reasons.push({
      kind: "WISH",
      at: wish.createdAt,
      priority: wish.priority,
      comment: wish.comment,
    });
  }

  if (training.referenceActive) {
    const outcomes = live.filter((r) => r.result !== "REGISTERED");
    const latest = outcomes
      .flatMap((r) => (r.date ? [{ result: r.result, date: r.date }] : []))
      .sort(
        (a, b) =>
          b.date.getTime() - a.date.getTime() ||
          RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result),
      )[0];
    if (
      latest &&
      (latest.result === "FAILED" || latest.result === "ABSENT") &&
      latest.date.getTime() > addMonthsUtc(config.day, -RETRY_MONTHS).getTime() &&
      !outcomes.some((r) => r.result === "PASSED" && r.date === null)
    ) {
      reasons.push({ kind: latest.result, at: latest.date });
    }

    const cancelled = cancelledDate(training.records, outcomes);
    if (cancelled) reasons.push({ kind: "DATE_CANCELLED", at: cancelled });

    if (person.status !== "CANDIDATE") {
      // Without the registrations: an undated one must not hide the expiry.
      const state = trainingState(outcomes, config.day, config.alertDays);
      if (state.status === "EXPIRED" || state.status === "EXPIRING") {
        reasons.push({ kind: state.status, at: state.expiresAt });
      }
    }

    if (registrations.length > 0) reasons.push({ kind: "NO_DATE" });
  }

  if (reasons.length === 0) return null;
  return {
    personId: person.id,
    referenceId: training.referenceId,
    wishId: wish?.id ?? null,
    reasons,
  };
}

/** Priority of the request, then expired, then the oldest reason. */
function rank(need: TrainingNeed) {
  const times = need.reasons.flatMap((r) => ("at" in r && r.at ? [r.at.getTime()] : []));
  return {
    priority: Math.max(0, ...need.reasons.map((r) => (r.kind === "WISH" ? r.priority : 0))),
    expired: need.reasons.some((r) => r.kind === "EXPIRED") ? 1 : 0,
    oldest: times.length > 0 ? Math.min(...times) : Number.MAX_SAFE_INTEGER,
  };
}

/** Needs of the given people, sorted; equal ones keep the order of `people`. */
export function trainingNeeds(
  people: readonly NeedPerson[],
  config: { day: Date; alertDays: number },
): TrainingNeed[] {
  return people
    .filter((p) => NEED_STATUSES.includes(p.status))
    .flatMap((p) => p.trainings.flatMap((t) => needOf(p, t, config) ?? []))
    .map((need) => ({ need, rank: rank(need) }))
    .sort(
      (a, b) =>
        b.rank.priority - a.rank.priority ||
        b.rank.expired - a.rank.expired ||
        a.rank.oldest - b.rank.oldest,
    )
    .map(({ need }) => need);
}
