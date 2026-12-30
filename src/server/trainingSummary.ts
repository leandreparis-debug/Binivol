import type { ReferenceCategory, TrainingResult } from "@/generated/prisma/enums";
import { classifyDeadline, type DeadlineClass } from "@/lib/deadlines";
import { heldStates } from "./qualification";

/**
 * Current state of a person's qualifications, from her training records.
 * Pure: shared by the directory (pills, next deadline) and the person page.
 *
 * Per reference, **the pass that counts** decides: the one of `heldState`
 * (`qualification.ts`), the most recent, dated before undated, or that of
 * another training it is held through (`via`). Its expiry is
 * the deadline, never the one of an older pass. A dated pass without expiry (no
 * validity rule) is « à jour »; an undated one without a known expiry is
 * « sans date ». The deadline filters of the directory apply the same rule in
 * SQL (`deadlineSql`, `services/directory.ts`).
 */

export interface SummaryReference {
  referenceId: string;
  code: string;
  label: string;
  category: ReferenceCategory;
  sortOrder: number;
}

export interface SummaryRecord extends SummaryReference {
  result: TrainingResult;
  date: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
}

export interface QualificationState extends SummaryReference {
  /** Obtention date of the pass that counts, or null. */
  obtainedAt: Date | null;
  /** Its expiry, or null (no expiry, or unknown). */
  expiresAt: Date | null;
  deadline: DeadlineClass;
  /** Code of the training it is held through (« par la FCFPSE »); null for its own pass. */
  via: string | null;
  /** Done, with no PSE to keep alive: no deadline, not held (`KEEPS_ALIVE`). */
  withoutPse: boolean;
}

/**
 * Qualifications held (PASSED, not cancelled), ordered by the reference list
 * order. `coverable`: the items of `SKILL_HELD_BY`, which the person may hold
 * without any line of theirs.
 */
export function qualificationsOf(
  records: readonly SummaryRecord[],
  day: Date,
  alertDays: number,
  coverable: readonly SummaryReference[] = [],
): QualificationState[] {
  const passes = records.filter((r) => r.result === "PASSED" && r.cancelledAt === null);
  const lines = Map.groupBy(passes, (r) => r.code);
  const items = new Map([...coverable, ...passes].map((r) => [r.code, r]));
  const states = [...heldStates(lines, day, alertDays)].flatMap(
    ([code, state]): QualificationState[] => {
      const item = items.get(code);
      if (!item) return [];
      const { obtainedAt, expiresAt, via } = state;
      const withoutPse = state.status === "WITHOUT_PSE";
      return [
        {
          referenceId: item.referenceId,
          code,
          label: item.label,
          category: item.category,
          sortOrder: item.sortOrder,
          obtainedAt,
          expiresAt,
          via,
          withoutPse,
          // Known date and no expiry: a permanent qualification, up to date.
          deadline:
            expiresAt === null && obtainedAt !== null && !withoutPse
              ? "ok"
              : classifyDeadline(expiresAt, day, alertDays),
        },
      ];
    },
  );
  return states.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
}

/** « Formations valides »: neither over nor without the PSE it keeps alive. */
export const isHeld = (s: QualificationState) => s.deadline !== "expired" && !s.withoutPse;

export interface DirectoryTrainingSummary {
  /** Codes of the first three valid qualifications (reference order). */
  qualifications: string[];
  /** Number of other valid qualifications (« +N »). */
  extra: number;
  /** The most urgent known deadline: the earliest expiry, past or future. */
  next: { code: string; expiresAt: Date; deadline: DeadlineClass } | null;
}

/** What the directory shows of the trainings of one person. */
export function directorySummary(states: readonly QualificationState[]): DirectoryTrainingSummary {
  const valid = states.filter(isHeld);
  let next: DirectoryTrainingSummary["next"] = null;
  for (const state of states) {
    // Held through another training: the deadline is that of the other one.
    if (!state.expiresAt || state.via) continue;
    if (!next || state.expiresAt.getTime() < next.expiresAt.getTime()) {
      next = { code: state.code, expiresAt: state.expiresAt, deadline: state.deadline };
    }
  }
  return {
    qualifications: valid.slice(0, 3).map((s) => s.code),
    extra: Math.max(valid.length - 3, 0),
    next,
  };
}

/** Counts for the hatched bar of the Formations tab: a pass counts once, if it counts. */
export function deadlineCounts(
  states: readonly QualificationState[],
): Record<DeadlineClass, number> {
  const counts: Record<DeadlineClass, number> = { ok: 0, soon: 0, expired: 0, none: 0 };
  for (const state of states) if (!state.via && !state.withoutPse) counts[state.deadline] += 1;
  return counts;
}
