import { ALERT_RULES, type Alert, type AlertCode } from "./alerts/rules";
import { heldState, isValidState, SKILL_HELD_BY } from "./qualification";
import type { TrainingLine } from "./services/personProfile";
import type { ReferenceOption } from "./services/trainings";
import { awaitsConfirmation, type NeedReason, type TrainingNeed } from "./trainingNeeds";

/**
 * « À traiter », « Tronc commun » and « Tronc commun PSE » of a person page. Pure: the table of
 * cases in `__tests__/personGlance.test.ts` is the reference of the rule.
 */

export type HandleItem =
  | {
      kind: "VALIDATE";
      line: TrainingLine;
      /** An imported or declared result that « Résultats à saisir » does not show. */
      toConfirm?: boolean;
    }
  /** No reason: a core module she never had. */
  | {
      kind: "REGISTER";
      referenceId: string;
      code: string;
      label: string;
      reasons: NeedReason[];
      /** What is missing before the PSE: no « Inscrire » yet. */
      blocked?: TrainingNeed["blocked"];
    }
  | { kind: "ALERT"; code: AlertCode; label: string; message: string; href: string };

export interface CoreModule {
  code: string;
  state: "HELD" | "PLANNED" | "AWAITED" | "EXPIRED" | "MISSING";
  /** Obtained, planned (`AWAITED`: its last day is over) or expired on this day; null when unknown or missing. */
  date: Date | null;
}

/** « Tronc commun PSE »: what `of`, which she holds, asks for (`REQUIRED_COMPANIONS`). */
export interface CompanionCore {
  of: string;
  modules: CoreModule[];
}

interface Skill {
  code: string;
  label: string;
}

/** The trainings that say what she does on the ground, or teaches. A function always does. */
const ON_THE_GROUND: ReadonlySet<string> = new Set([
  ...(SKILL_HELD_BY.PSE ?? []),
  "OPR",
  "FPSE",
  "FPSC",
  "I_GQS",
  "I_IPS",
  "I_IPSEN",
  "ASSIST_FORM",
]);

/** What the ECG adds to a PSE. Not an item of the reference list. */
export const PSE_ON_NETWORK: Skill = { code: "PSE_RESEAU", label: "PSE en réseau" };

/**
 * « Peut faire », on her page and in the directory: what she can do, not the
 * courses she followed (ADR-099). `trainings` are those she holds. A training
 * added later is a course: it does not show. A function added later does.
 */
export function canDo(trainings: readonly Skill[], functions: readonly Skill[]): Skill[] {
  const isPse = ({ code }: Skill) => SKILL_HELD_BY.PSE?.includes(code) === true;
  const pse = trainings.filter(isPse);
  const network = pse.length > 0 && trainings.some((t) => t.code === "ECG");
  return [
    ...pse,
    ...(network ? [PSE_ON_NETWORK] : []),
    ...trainings.filter((t) => ON_THE_GROUND.has(t.code) && !isPse(t)),
    ...functions,
  ].map(({ code, label }) => ({ code, label }));
}

const time = (day: Date | null) => day?.getTime() ?? Number.POSITIVE_INFINITY;
/** Waits for its day or its result; a cancelled date waits for neither. */
const stands = (l: TrainingLine) => l.pending && l.dateCancelledAt === null;
/** Waiting lines, the earliest day first. */
const byDay = (a: TrainingLine, b: TrainingLine) => time(a.lastDay) - time(b.lastDay);

/**
 * What to handle, in order: trainings whose day has passed without a result,
 * alerts of high priority, trainings to register, other alerts, trainings
 * planned later, results to confirm. One line per training: an alert about a
 * training that has a line is dropped, except the one about its reference, which
 * no line tells. An old result to confirm hides neither an alert nor a core
 * module to register.
 */
export function handleItems(
  input: {
    lines: TrainingLine[];
    needs: TrainingNeed[];
    alerts: Alert[];
    core: CoreModule[];
    /** Those asked for: none for somebody suspended or gone, like `core`. */
    companions: CompanionCore[];
    references: ReferenceOption[];
  },
  today: Date,
): HandleItem[] {
  const references = new Map(input.references.map((r) => [r.id, r]));
  // Too old, coming or undated: it replaces no need, as in « À inscrire ».
  const isDoubtful = (l: TrainingLine) =>
    l.result === "TO_CONFIRM" &&
    !awaitsConfirmation(
      { result: l.result, date: l.lastDay, cancelledAt: null, session: null },
      today,
    );
  const standing = input.lines.filter(stands).sort(byDay);
  const waiting = standing.filter((l) => !isDoubtful(l));
  const isPast = (l: TrainingLine) => time(l.lastDay) < today.getTime();

  /** Trainings with a line, by id. */
  const told = new Set<string>();
  const claim = (referenceId: string) => {
    const first = !told.has(referenceId);
    told.add(referenceId);
    return first;
  };
  const validate = (lines: TrainingLine[], toConfirm = false): HandleItem[] =>
    lines
      .filter((l) => claim(l.referenceId))
      .map((line) => ({ kind: "VALIDATE", line, toConfirm }));
  const register = (
    reference: ReferenceOption,
    reasons: NeedReason[],
    blocked?: TrainingNeed["blocked"],
  ): HandleItem => ({
    kind: "REGISTER",
    referenceId: reference.id,
    code: reference.code,
    label: reference.label,
    reasons,
    ...(blocked && { blocked }),
  });

  const past = validate(waiting.filter(isPast));
  const toRegister = input.needs.flatMap((need) => {
    const reference = references.get(need.referenceId);
    return reference && claim(need.referenceId)
      ? [register(reference, need.reasons, need.blocked)]
      : [];
  });
  // A module only missing, like those below: it does not tell an old result to confirm.
  const missingOnly = input.needs.filter((n) =>
    n.reasons.every((r) => r.kind === "CORE_MODULE" || r.kind === "COMPANION"),
  );
  const planned = validate(waiting.filter((l) => !isPast(l)));
  const covered = (referenceId: string) =>
    input.alerts.some((a) => a.code === "TRAINING_EXPIRED" && a.referenceId === referenceId) ||
    holds(input.lines.find((l) => l.referenceId === referenceId)?.code ?? "", input.lines, today);
  const lacking = input.core
    .filter((m) => m.state !== "HELD")
    .map((m) => input.references.find((r) => r.code === m.code));
  const companions = input.companions
    .flatMap((c) => c.modules)
    .filter((m) => m.state !== "HELD")
    .map((m) => input.references.find((r) => r.code === m.code));
  const modules = lacking.flatMap((r) => (r?.active && claim(r.id) ? [r] : []));
  toRegister.push(...modules.map((r) => register(r, [])));

  const alerts = input.alerts.filter((a) => {
    if (a.code === "INACTIVE_REFERENCE") return true;
    // Told by the line of its date, unless that date was cancelled.
    if (a.code === "RESULT_PENDING") return false;
    if (a.code === "CORE_INCOMPLETE") return !lacking.every((r) => r && told.has(r.id));
    if (a.code === "COMPANION_MISSING")
      return companions.length === 0 || !companions.every((r) => r && told.has(r.id));
    return a.referenceId === null || !told.has(a.referenceId);
  });
  // After the alerts and the core modules: an old result to confirm hides no need,
  // and has its own line next to a module to register.
  for (const id of [...modules.map((r) => r.id), ...missingOnly.map((n) => n.referenceId)])
    told.delete(id);
  const toConfirm = validate(
    standing.filter((l) => isDoubtful(l) && !covered(l.referenceId)),
    true,
  );
  const alertItems = (kept: Alert[]): HandleItem[] =>
    kept.map(({ code, message, href }) => ({
      kind: "ALERT",
      code,
      label: ALERT_RULES[code].label,
      message,
      href,
    }));
  return [
    ...past,
    ...alertItems(alerts.filter((a) => a.priority === "HIGH")),
    ...toRegister,
    ...alertItems(alerts.filter((a) => a.priority !== "HIGH")),
    ...planned,
    ...toConfirm,
  ];
}

/** State of one training, from all her lines: those of another one may count (`heldState`). */
const stateOf = (code: string, lines: readonly TrainingLine[], today: Date, alertDays: number) =>
  heldState(
    code,
    (c) =>
      lines.filter((l) => l.code === c && !l.cancelled).map((l) => ({ ...l, cancelledAt: null })),
    today,
    alertDays,
  );

/** A valid pass; the alert delay only tells « expire bientôt », still valid. */
const holds = (code: string, lines: readonly TrainingLine[], today: Date) =>
  isValidState(stateOf(code, lines, today, 0).status);

const isMiss = (l: TrainingLine) => l.result === "FAILED" || l.result === "ABSENT";
const first = (l: TrainingLine) => (l.date ?? l.lastDay)?.getTime() ?? 0;

/**
 * The modules of a common core, with where she is. What another training is
 * worth is said in one place for all of them: `SKILL_HELD_BY` (`heldState`).
 */
export function coreModules(
  codes: readonly string[],
  lines: TrainingLine[],
  today: Date,
  alertDays: number,
): CoreModule[] {
  return [...new Set(codes)].flatMap((code): CoreModule[] => {
    const own = lines.filter((l) => l.code === code && !l.cancelled);
    const { status, obtainedAt, expiresAt } = stateOf(code, lines, today, alertDays);
    if (isValidState(status)) return [{ code, state: "HELD", date: obtainedAt }];
    const [planned] = own.filter((l) => stands(l) && l.lastDay && l.lastDay >= today).sort(byDay);
    if (planned) return [{ code, state: "PLANNED", date: planned.date ?? planned.lastDay }];
    // Like the page of a trainee: unless she failed or missed a later date.
    const awaited = own
      .filter((l) => stands(l) && l.result === "REGISTERED" && l.lastDay)
      .filter((l) => !own.some((o) => isMiss(o) && first(o) > first(l)))
      .sort(byDay)
      .at(-1);
    if (awaited) return [{ code, state: "AWAITED", date: awaited.date ?? awaited.lastDay }];
    if (own.some((l) => l.result === "PASSED"))
      return [{ code, state: "EXPIRED", date: expiresAt }];
    return [{ code, state: "MISSING", date: null }];
  });
}

/** « Tronc commun PSE », for each training she holds that asks for others. */
export function companionCores(
  companions: Readonly<Record<string, readonly string[]>>,
  lines: TrainingLine[],
  today: Date,
  alertDays: number,
): CompanionCore[] {
  return Object.entries(companions)
    .filter(([of, codes]) => codes.length > 0 && holds(of, lines, today))
    .map(([of, codes]) => ({ of, modules: coreModules(codes, lines, today, alertDays) }));
}
