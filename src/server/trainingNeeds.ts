import type { PersonStatus, TrainingResult, TrainingWishStatus } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { heldFrom, isValidState } from "./qualification";
import { addMonthsUtc, isValidOn } from "./reference";
import type { PseBlock } from "./trainees";

/**
 * Who still has to be registered for a training (« À inscrire »). Pure, and
 * computed on display: nothing is stored, no wish is created. The table of
 * cases in `__tests__/trainingNeeds.test.ts` is the reference of the rule.
 *
 * One line per person and training, with all its reasons. Somebody registered
 * on a date that stands is out, even when the date is past and waits for its
 * result. Days are calendar days at 00:00 UTC (Prisma `@db.Date`).
 *
 * A request is entered by a manager on purpose: it is never hidden, even when
 * the training is still valid. It then says so (`stillValid`).
 *
 * A failure or an absence **without a date** (old workbook: the app now asks
 * for it) has no age, so `RETRY_MONTHS` cannot drop it. Permanent rule: it
 * keeps the person here, with `at: null`, until something valid or planned
 * covers it: a pass still valid (dated or not), a registration on a date, a
 * result about to be confirmed, or a later dated result of its own.
 *
 * Trainees (`./trainees.ts`): a module of theirs that is neither valid nor on a
 * date is to register, like the PSE once every step is done. Same answer as the
 * PSE rule: a date past, then a failure or an absence later, is not a date.
 * The common core of the PSE follows the same rule, for who holds the PSE.
 *
 * Held through another training (`covers`: an FCPSE by an FCFPSE): a pass of
 * the other one, or a date taken for it, does what one of its own would. The
 * expiry is told once, on the training that decides.
 */

/** A failure, an absence or a cancelled date this old no longer sends the person back. */
export const RETRY_MONTHS = 12;

export type NeedReason =
  | {
      kind: "WISH";
      at: Date;
      priority: number;
      comment: string | null;
      /** She has the training, and it does not expire soon. */
      stillValid?: true;
    }
  | {
      kind: "FAILED" | "ABSENT" | "DATE_CANCELLED" | "EXPIRED" | "EXPIRING";
      /** Day of the result (null: unknown), of the cancelled date, or last day of validity. */
      at: Date | null;
    }
  | { kind: "NO_DATE" }
  /** A module a trainee still has to do. */
  | { kind: "CORE_MODULE" }
  /** « Tronc commun PSE »: `of`, which she holds, asks for this training (`REQUIRED_COMPANIONS`). */
  | { kind: "COMPANION"; of: string }
  /** A yearly course to do, for `of` that she passed (`ASKED_COURSES`). */
  | { kind: "YEARLY"; of: string }
  /** A trainee whose steps are all done, not registered for the PSE. */
  | { kind: "PSE_READY" };

export interface NeedRecord {
  result: TrainingResult;
  date: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  session: { startDate: Date; endDate: Date | null; cancelledAt: Date | null } | null;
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
  /** A module asked of her, a trainee. */
  core?: boolean;
  /** Codes she holds that ask for this training. */
  companionOf?: readonly string[];
  /** The trainings it may be held through (`SKILL_HELD_BY`), with her lines. */
  covers?: readonly { code: string; active: boolean; records: readonly NeedRecord[] }[];
  /** A yearly course without the training it keeps alive (`lacksKept`): nothing to renew. */
  withoutBase?: boolean;
  /** A yearly course to do (`yearlyCourse`), for this code; it replaces an old expiry. */
  dueFor?: string;
  /** A yearly course that what she passed this year makes up for. */
  notDue?: boolean;
  /** She is a trainee, may be registered for the PSE and is not. */
  pseReady?: boolean;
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
  /** What is missing before the PSE: she cannot be registered yet. */
  blocked?: PseBlock["missing"];
}

/** Statuses that may be registered. */
export const NEED_STATUSES: readonly PersonStatus[] = ["CANDIDATE", "ACTIVE", "PAUSED"];

/** Results of the same day: the first one counts. */
const RESULT_ORDER: readonly TrainingResult[] = ["PASSED", "TO_CONFIRM", "FAILED", "ABSENT"];

/** First day that is too old to count: exactly `RETRY_MONTHS` before `day`. */
const retryCutoff = (day: Date) => addMonthsUtc(day, -RETRY_MONTHS);

/**
 * A result to confirm that « Résultats à saisir » shows: live, over before
 * `day` (last day of its date, else its own day) and less than `RETRY_MONTHS`
 * ago, not on a cancelled date. The only ones that may replace a need: any
 * other is ignored by the rule.
 */
export function awaitsConfirmation(
  record: Pick<NeedRecord, "result" | "date" | "cancelledAt"> & {
    session: { startDate: Date; endDate: Date | null; cancelledAt: Date | null } | null;
  },
  day: Date,
): boolean {
  const { session } = record;
  const last = session ? (session.endDate ?? session.startDate) : record.date;
  return (
    record.result === "TO_CONFIRM" &&
    record.cancelledAt === null &&
    !session?.cancelledAt &&
    last !== null &&
    last.getTime() < day.getTime() &&
    last.getTime() > retryCutoff(day).getTime()
  );
}

const registrationDay = (r: Pick<NeedRecord, "date" | "session">) => r.session?.startDate ?? r.date;

/**
 * The latest cancelled date the person was registered on, unless something
 * newer replaced it. The line has the same `cancelledAt` as its session; the
 * old version left the line live. A line cancelled on its own is not one, nor
 * is a day `RETRY_MONTHS` ago or more.
 */
function cancelledDate(
  records: readonly NeedRecord[],
  outcomes: readonly NeedRecord[],
  today: Date,
) {
  const cutoff = retryCutoff(today);
  const days = records.flatMap((r) => {
    const at = r.session?.cancelledAt;
    if (!r.session || !at || r.result !== "REGISTERED") return [];
    if (r.cancelledAt !== null && r.cancelledAt.getTime() !== at.getTime()) return [];
    const day = r.session.startDate;
    if (day.getTime() <= cutoff.getTime()) return [];
    // Another date may come before the cancelled one: count from the cancellation.
    const since = Math.min(day.getTime(), toParisDay(at).getTime());
    // A pass that has expired since replaces nothing.
    const replaced = outcomes.some(
      (o) =>
        isValidOn(o.expiresAt, today) &&
        (o.date
          ? o.date.getTime() >= since
          : o.result === "PASSED" && o.createdAt.getTime() > at.getTime()),
    );
    return replaced ? [] : [day];
  });
  return days.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
}

/**
 * Results that decide on the expiry. A result to confirm hides it only when it
 * is dated after the pass that counts.
 */
function expiryRecords(outcomes: readonly NeedRecord[]): NeedRecord[] {
  const lastPass = Math.max(
    ...outcomes.flatMap((r) => (r.result === "PASSED" && r.date ? [r.date.getTime()] : [])),
  );
  return outcomes.filter(
    (r) => r.result !== "TO_CONFIRM" || (r.date !== null && r.date.getTime() > lastPass),
  );
}

/** The undated registration was followed by a pass that is still valid. */
function passedSince(registration: NeedRecord, outcomes: readonly NeedRecord[], day: Date) {
  const created = toParisDay(registration.createdAt).getTime();
  return outcomes.some(
    (r) =>
      r.result === "PASSED" &&
      r.date !== null &&
      r.date.getTime() > created &&
      isValidOn(r.expiresAt, day),
  );
}

const passes = (records: readonly NeedRecord[]) => records.filter((r) => r.result === "PASSED");

/** Waits for a date that stands, or its result; a later failure or absence ends the wait. */
export function waitsForDate(
  r: Pick<NeedRecord, "result" | "date" | "session">,
  live: readonly Pick<NeedRecord, "result" | "date" | "session">[],
  today: Date,
): boolean {
  const on = registrationDay(r);
  if (on === null || r.session?.cancelledAt) return false;
  if (r.result !== "REGISTERED" && !(r.result === "TO_CONFIRM" && r.session)) return false;
  const past = (r.session?.endDate ?? on).getTime() < today.getTime();
  return !(
    past &&
    live.some(
      (o) =>
        (o.result === "FAILED" || o.result === "ABSENT") &&
        !o.session?.cancelledAt &&
        (registrationDay(o)?.getTime() ?? 0) > on.getTime(),
    )
  );
}

function needOf(
  person: NeedPerson,
  training: NeedTraining,
  config: { day: Date; alertDays: number },
): TrainingNeed | null {
  const live = training.records.filter((r) => r.cancelledAt === null);
  // A registration on a cancelled date no longer counts as one.
  const registrations = live.filter((r) => r.result === "REGISTERED" && !r.session?.cancelledAt);
  const waits = live.some((r) => waitsForDate(r, live, config.day));
  const companionOf = training.companionOf ?? [];
  const asked = training.core === true || companionOf.length > 0;
  if (registrations.some((r) => registrationDay(r) !== null) && (waits || !asked)) return null;

  const covers = (training.covers ?? []).map((c) => ({
    ...c,
    records: c.records.filter((r) => r.cancelledAt === null),
  }));
  const coverPasses = covers.flatMap((c) => passes(c.records));
  const coverWaits = covers.some((c) =>
    c.records.some((r) => waitsForDate(r, c.records, config.day)),
  );

  const cutoff = retryCutoff(config.day);
  // Only what may replace a need: a result that counts by itself or is shown elsewhere.
  const results = live
    .filter((r) => r.result !== "REGISTERED")
    .map((r) => ({ ...r, date: r.date ?? r.session?.startDate ?? null }));
  const outcomes = results.filter((r) => {
    if (r.result === "PASSED") return true;
    if (r.result === "TO_CONFIRM") return awaitsConfirmation(r, config.day);
    return r.date !== null && r.date.getTime() > cutoff.getTime();
  });
  /** With the passes that make up for a failure or a cancelled date. */
  const outcomesOfBoth = [...outcomes, ...coverPasses];
  const undated =
    training.referenceActive &&
    registrations.some(
      (r) => registrationDay(r) === null && !passedSince(r, outcomesOfBoth, config.day),
    );
  const stateOf = (own: readonly NeedRecord[]) =>
    heldFrom(
      own,
      covers.map((c) => ({ code: c.code, records: passes(c.records) })),
      config.day,
      config.alertDays,
    );

  const reasons: NeedReason[] = [];
  const wish = training.wishes.find(
    (w) =>
      w.status === "OPEN" || w.status === "WAITLISTED" || (w.status === "SCHEDULED" && !undated),
  );
  if (wish) {
    const { status } = stateOf(outcomes);
    reasons.push({
      kind: "WISH",
      at: wish.createdAt,
      priority: wish.priority,
      comment: wish.comment,
      ...(isValidState(status) &&
        status !== "EXPIRING" &&
        !training.withoutBase && { stillValid: true }),
    });
  }

  if (training.referenceActive) {
    const latest = outcomesOfBoth
      .flatMap((r) => (r.date ? [{ result: r.result, date: r.date }] : []))
      .sort(
        (a, b) =>
          b.date.getTime() - a.date.getTime() ||
          RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result),
      )[0];
    const missed = latest?.result === "FAILED" || latest?.result === "ABSENT" ? latest : null;
    // A date that is not known: nothing says it is old, nor that a pass came after it.
    const unknown = results
      .flatMap((r) =>
        (r.result === "FAILED" || r.result === "ABSENT") && r.date === null ? [r.result] : [],
      )
      .sort((a, b) => RESULT_ORDER.indexOf(a) - RESULT_ORDER.indexOf(b))[0];
    if (missed && !coverWaits) {
      if (!outcomesOfBoth.some((r) => r.result === "PASSED" && r.date === null))
        reasons.push({ kind: missed.result as "FAILED" | "ABSENT", at: missed.date });
    } else if (
      unknown &&
      !missed &&
      !coverWaits &&
      !outcomes.some((r) => r.result === "TO_CONFIRM") &&
      !isValidState(stateOf(outcomes).status)
    ) {
      reasons.push({ kind: unknown, at: null });
    }

    const cancelled = cancelledDate(training.records, outcomesOfBoth, config.day);
    if (cancelled && !coverWaits) reasons.push({ kind: "DATE_CANCELLED", at: cancelled });

    if (training.dueFor && person.status !== "CANDIDATE") {
      const awaited = waits || outcomes.some((r) => r.result === "TO_CONFIRM");
      if (!awaited) reasons.push({ kind: "YEARLY", of: training.dueFor });
    } else if (
      person.status !== "CANDIDATE" &&
      !coverWaits &&
      !training.withoutBase &&
      !training.notDue
    ) {
      // Without the registrations: an undated one must not hide the expiry.
      const state = stateOf(expiryRecords(outcomes));
      // Told on the training that decides, unless nobody can be registered for it any more.
      const told = covers.some((c) => c.code === state.via && c.active);
      if (!told && (state.status === "EXPIRED" || state.status === "EXPIRING")) {
        reasons.push({ kind: state.status, at: state.expiresAt });
      }
    }

    if (undated) reasons.push({ kind: "NO_DATE" });
    if (asked && !waits && !isValidState(stateOf(passes(live)).status)) {
      if (training.core) reasons.push({ kind: "CORE_MODULE" });
      for (const of of companionOf) reasons.push({ kind: "COMPANION", of });
    }
    if (training.pseReady) reasons.push({ kind: "PSE_READY" });
  }

  if (reasons.length === 0) return null;
  return {
    personId: person.id,
    referenceId: training.referenceId,
    wishId: wish?.id ?? null,
    reasons,
  };
}

/** A line of the training, to imagine it with another result. */
export interface NeedLine extends NeedRecord {
  id: string;
  sessionId: string | null;
}

/** A date as a screen shows it; without `sessionId`, imported lines of the same day. */
export interface NeedDate {
  sessionId: string | null;
  startDate: Date;
  endDate: Date | null;
  cancelledAt: Date | null;
}

export interface Returns {
  /** Listed in « À inscrire » once the date is cancelled. */
  comesBack: boolean;
  /** Listed there once this line is « Pas obtenue » or « Absence ». */
  comesBackAfterMiss: boolean;
}

/**
 * What the rule above will say of somebody after her date is cancelled, or
 * after her line gets a failure or an absence. Her lines are changed as
 * `services/trainingDates.ts` changes them, then `trainingNeeds` answers. Her
 * request changes nothing here: `SCHEDULED` counts like `OPEN` once no date is left.
 */
export function returnsAfter(
  person: Omit<NeedPerson, "trainings">,
  training: Omit<NeedTraining, "records"> & { records: readonly NeedLine[] },
  line: { id: string; date: NeedDate },
  config: { day: Date; alertDays: number },
): Returns {
  const { sessionId, ...date } = line.date;
  // In the evening of `day`, after all that was entered; the same day in Paris.
  const at = date.cancelledAt ?? new Date(config.day.getTime() + 21 * 60 * 60 * 1000);
  const pending = (r: NeedLine) => r.result === "REGISTERED" || r.result === "TO_CONFIRM";
  const joins = (r: NeedLine) =>
    r.sessionId === null &&
    r.cancelledAt === null &&
    r.date?.getTime() === date.startDate.getTime() &&
    pending(r);
  const listed = (records: NeedRecord[]) =>
    trainingNeeds([{ ...person, trainings: [{ ...training, records }] }], config).length > 0;

  const cancelled = training.records.map((r) =>
    (sessionId !== null && r.sessionId === sessionId) || joins(r)
      ? {
          ...r,
          cancelledAt: r.cancelledAt ?? (r.result === "REGISTERED" ? at : null),
          session: { ...date, cancelledAt: at },
        }
      : r,
  );
  const own = training.records.find((r) => r.id === line.id);
  const attaches = own?.result === "REGISTERED" && joins(own);
  const missed = training.records.map((r): NeedRecord => {
    if (r.id === line.id)
      return { ...r, result: "FAILED", date: r.date ?? date.startDate, expiresAt: null };
    // Her imported duplicates of this day are cancelled when the line joins the date.
    return attaches && joins(r) ? { ...r, cancelledAt: at } : r;
  });
  return { comesBack: listed(cancelled), comesBackAfterMiss: listed(missed) };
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
