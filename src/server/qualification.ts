import type { TrainingResult } from "@/generated/prisma/enums";
import { classifyDeadline } from "@/lib/deadlines";

/**
 * **One state per person and reference item** (step 10), as in the legacy
 * tool. Pure: the person page, the directory and the matrix (step 13) all read
 * it from here.
 *
 * Trainings:
 * - cancelled lines are ignored;
 * - the **most recent PASSED** line counts (dated before undated), as in SQL
 *   (`heldSql`, `skillSql.ts`);
 * - `VALID` (dated, not expired), `EXPIRING` (within the alert delay),
 *   `VALID_UNDATED` (passed, obtention date unknown, no known expiry in the
 *   past), `EXPIRED`;
 * - without a valid pass: `REGISTERED` (a future session), then
 *   `TO_CONFIRM`, then `EXPIRED`, then `NONE`;
 * - a `REGISTERED` line whose session is past is a « résultat à reporter ».
 *
 * Functions: `FUNCTION_ACTIVE` (an appointment covering the day),
 * `FUNCTION_ENDED` (only finished ones), `NONE`.
 *
 * A training may also be held through another one (`SKILL_HELD_BY`): every
 * screen reads `heldStates`, which looks at both.
 */

/**
 * Skills held through another one, itself included. Any other code stands for
 * itself: a PSC is not deduced from a PSE, nor a PSE from an FCPSE. The FCFPSE
 * (yearly course of a PSE trainer) counts as an FCPSE until its own expiry,
 * never the reverse (ADR-094).
 */
export const SKILL_HELD_BY: Readonly<Record<string, readonly string[]>> = {
  PSE: ["PSE", "PSE1", "PSE2"],
  PSE1: ["PSE1", "PSE2"],
  FCPSE: ["FCPSE", "FCFPSE"],
};

/** The other trainings through which `code` is held. */
export const heldThrough = (code: string): string[] =>
  (SKILL_HELD_BY[code] ?? []).filter((other) => other !== code);

/**
 * Yearly courses, and the training each one keeps alive (ADR-095, ADR-099).
 * Without a pass of `base` (dated or not, even over), a course is done but has
 * no deadline and is not held: `WITHOUT_BASE`. `asked`: who passed `base` needs
 * the course every year, except the year of `base` itself: `DUE`. Nobody is
 * asked for a first FCPSE.
 */
export const KEEPS_ALIVE: Readonly<Record<string, { base: string; asked: boolean }>> = {
  FCPSE: { base: "PSE", asked: false },
  FCFPSE: { base: "PSE", asked: false },
  FCCI: { base: "F_CI", asked: true },
};

/** The courses asked every year, with what they keep alive. */
export const ASKED_COURSES = Object.entries(KEEPS_ALIVE).flatMap(([code, { base, asked }]) =>
  asked ? [{ code, base }] : [],
);

/** The codes one of which must be passed for `code` to count; none for most. */
export const keptAliveCodes = (code: string): readonly string[] => {
  const base = KEEPS_ALIVE[code]?.base;
  return base ? (SKILL_HELD_BY[base] ?? [base]) : [];
};

/** The first day of the year of `day`: a `base` passed since then needs no course yet. */
export const firstOfYear = (day: Date) => new Date(Date.UTC(day.getUTCFullYear(), 0, 1));

/** Every code whose lines decide on the state of `code`. */
export const decidingCodes = (code: string): string[] => [
  code,
  ...heldThrough(code),
  ...keptAliveCodes(code),
];

const isPass = (r: RecordFact) => r.result === "PASSED" && r.cancelledAt === null;

/** Nothing for `code` to keep alive: its passes count for nothing. */
export const lacksKept = (
  code: string,
  linesOf: (code: string) => readonly RecordFact[],
): boolean => {
  const kept = keptAliveCodes(code);
  return kept.length > 0 && !kept.some((c) => linesOf(c).some(isPass));
};

/** `code` is asked every year of who passed its base: due, or not before next year; null otherwise. */
export function yearlyCourse(
  code: string,
  linesOf: (code: string) => readonly RecordFact[],
  day: Date,
): "DUE" | "NOT_YET" | null {
  if (!KEEPS_ALIVE[code]?.asked || lacksKept(code, linesOf)) return null;
  const held = isValidState(trainingState(linesOf(code).filter(isPass), day, 0).status);
  if (held) return null;
  const since = firstOfYear(day).getTime();
  const thisYear = keptAliveCodes(code).some((c) =>
    linesOf(c).some((r) => isPass(r) && r.date !== null && r.date.getTime() >= since),
  );
  return thisYear ? "NOT_YET" : "DUE";
}

export type QualificationStatus =
  | "VALID"
  | "VALID_UNDATED"
  | "EXPIRING"
  | "EXPIRED"
  /** Passed, but without the training it keeps alive (`KEEPS_ALIVE`). */
  | "WITHOUT_BASE"
  /** A yearly course to do, never done or over (`ASKED_COURSES`). */
  | "DUE"
  | "REGISTERED"
  | "TO_CONFIRM"
  | "FUNCTION_ACTIVE"
  | "FUNCTION_ENDED"
  | "NONE";

export const QUALIFICATION_LABELS: Record<QualificationStatus, string> = {
  VALID: "Valide",
  VALID_UNDATED: "Valide (date inconnue)",
  EXPIRING: "Expire bientôt",
  EXPIRED: "Expirée",
  WITHOUT_BASE: "Formation de base à vérifier",
  DUE: "À faire",
  REGISTERED: "Inscrit(e)",
  TO_CONFIRM: "À confirmer",
  FUNCTION_ACTIVE: "Fonction en cours",
  FUNCTION_ENDED: "Fonction terminée",
  NONE: "Aucune",
};

/** States that count as « holds this competence » (Trouver, prerequisites). */
export const VALID_STATES: readonly QualificationStatus[] = [
  "VALID",
  "VALID_UNDATED",
  "EXPIRING",
  "FUNCTION_ACTIVE",
];

export interface RecordFact {
  result: TrainingResult;
  /** Obtention date (or session date for a registration). */
  date: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
  /** Start of the linked session, if any. */
  sessionStart?: Date | null;
}

export interface AppointmentFact {
  startDate: Date | null;
  endDate: Date | null;
  cancelledAt: Date | null;
}

export interface TrainingState {
  status: QualificationStatus;
  /** Obtention date of the pass that counts. */
  obtainedAt: Date | null;
  /** Its expiry (last valid day), or null. */
  expiresAt: Date | null;
  /** A registration to a past session still waits for its result. */
  pendingResult: boolean;
}

const time = (d: Date | null | undefined) => (d ? d.getTime() : Number.NEGATIVE_INFINITY);

/** Last valid day, a pass without expiry coming after any date. */
const lastDay = (r: RecordFact) => r.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;

export function trainingState(
  records: readonly RecordFact[],
  day: Date,
  alertDays: number,
): TrainingState {
  const live = records.filter((r) => r.cancelledAt === null);
  const registrations = live.filter((r) => r.result === "REGISTERED");
  const when = (r: RecordFact) => r.sessionStart ?? r.date;
  const pendingResult = registrations.some((r) => {
    const at = when(r);
    return at !== null && at.getTime() < day.getTime();
  });
  const futureRegistration = registrations.some((r) => {
    const at = when(r);
    return at === null || at.getTime() >= day.getTime();
  });

  const passed = live
    .filter((r) => r.result === "PASSED")
    // Two passes of the same day, or undated: the one valid the longest.
    .sort((a, b) => time(b.date) - time(a.date) || lastDay(b) - lastDay(a));
  const best = passed[0];
  if (best) {
    const deadline = classifyDeadline(best.expiresAt, day, alertDays);
    if (deadline !== "expired") {
      const dated = deadline === "soon" ? "EXPIRING" : "VALID";
      return {
        status: best.date === null ? "VALID_UNDATED" : dated,
        obtainedAt: best.date,
        expiresAt: best.expiresAt,
        pendingResult,
      };
    }
  }
  const base = {
    obtainedAt: best?.date ?? null,
    expiresAt: best?.expiresAt ?? null,
    pendingResult,
  };
  if (futureRegistration || pendingResult) return { status: "REGISTERED", ...base };
  if (live.some((r) => r.result === "TO_CONFIRM")) return { status: "TO_CONFIRM", ...base };
  if (best) return { status: "EXPIRED", ...base };
  return { status: "NONE", ...base };
}

export interface HeldState extends TrainingState {
  /** Code of the other training that decides (« par la FCFPSE »); null for its own lines. */
  via: string | null;
}

/**
 * State of a training from its own lines and from those of the trainings it is
 * held through (`others`). The pass that counts, over all of them: a dated one before an
 * undated one, then the one valid the longest, its own on a tie. Without a
 * valid pass, a date taken for either is a date taken. Mirror of `heldSql`.
 */
export function heldFrom(
  lines: readonly RecordFact[],
  others: readonly { code: string; records: readonly RecordFact[] }[],
  day: Date,
  alertDays: number,
): HeldState {
  const own = { via: null as string | null, state: trainingState(lines, day, alertDays) };
  const all = [
    own,
    ...others.map((o) => ({ via: o.code, state: trainingState(o.records, day, alertDays) })),
  ];
  const until = (s: TrainingState) => s.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const [best] = all
    .filter(({ state }) => isValidState(state.status) || state.expiresAt !== null)
    .sort(
      (a, b) =>
        Number(b.state.obtainedAt !== null) - Number(a.state.obtainedAt !== null) ||
        until(b.state) - until(a.state),
    );
  const from = (chosen: typeof own, status = chosen.state.status): HeldState => ({
    status,
    obtainedAt: best?.state.obtainedAt ?? null,
    expiresAt: best?.state.expiresAt ?? null,
    pendingResult: own.state.pendingResult,
    via: chosen.via,
  });
  if (best && isValidState(best.state.status)) return from(best);
  const waiting =
    all.find(({ state }) => state.status === "REGISTERED") ??
    all.find(({ state }) => state.status === "TO_CONFIRM");
  if (waiting) return from(waiting);
  return best ? from(best, "EXPIRED") : from(own, "NONE");
}

/** `heldFrom` for one code, `linesOf` giving the lines of any, then the rules of `KEEPS_ALIVE`. */
export function heldState(
  code: string,
  linesOf: (code: string) => readonly RecordFact[],
  day: Date,
  alertDays: number,
): HeldState {
  const others = heldThrough(code).map((other) => ({ code: other, records: linesOf(other) }));
  const state = heldFrom(linesOf(code), others, day, alertDays);
  if (!lacksKept(code, linesOf)) {
    if (state.status !== "NONE" && state.status !== "EXPIRED") return state;
    const yearly = yearlyCourse(code, linesOf, day);
    if (yearly === "DUE") return { ...state, status: "DUE" };
    return yearly === "NOT_YET" ? { ...state, expiresAt: null, status: "NONE" } : state;
  }
  const done = isValidState(state.status) || state.status === "EXPIRED";
  return { ...state, expiresAt: null, status: done ? "WITHOUT_BASE" : state.status };
}

/** The codes that may have a state without any line of theirs. */
export const DERIVED_CODES: ReadonlySet<string> = new Set([
  ...Object.keys(SKILL_HELD_BY),
  ...ASKED_COURSES.map((c) => c.code),
]);

/**
 * One state per code the person has lines for, per yearly course she has to do,
 * and per code held through one of her lines. The latter is left out once it is over: the other training says it.
 */
export function heldStates(
  lines: ReadonlyMap<string, readonly RecordFact[]>,
  day: Date,
  alertDays: number,
): Map<string, HeldState> {
  const states = new Map<string, HeldState>();
  for (const code of new Set([...lines.keys(), ...DERIVED_CODES])) {
    const state = heldState(code, (c) => lines.get(c) ?? [], day, alertDays);
    if (lines.has(code) || !["NONE", "EXPIRED", "WITHOUT_BASE"].includes(state.status))
      states.set(code, state);
  }
  return states;
}

export function functionState(
  appointments: readonly AppointmentFact[],
  day: Date,
): { status: QualificationStatus; since: Date | null } {
  const live = appointments.filter((a) => a.cancelledAt === null);
  const active = live
    .filter(
      (a) =>
        (a.startDate === null || a.startDate.getTime() <= day.getTime()) &&
        (a.endDate === null || a.endDate.getTime() >= day.getTime()),
    )
    .sort((a, b) => time(b.startDate) - time(a.startDate));
  if (active[0]) return { status: "FUNCTION_ACTIVE", since: active[0].startDate };
  if (live.some((a) => a.endDate !== null && a.endDate.getTime() < day.getTime())) {
    return { status: "FUNCTION_ENDED", since: null };
  }
  return { status: "NONE", since: null };
}

export function isValidState(status: QualificationStatus): boolean {
  return VALID_STATES.includes(status);
}
