import type {
  MissionAttendanceState,
  MissionRole,
  MissionType,
  TrainingResult,
} from "@/generated/prisma/enums";
import { isValidState, trainingState } from "./qualification";

/**
 * The way of a trainee up to the PSE (lot 6). Pure, and computed on display:
 * only the gear dates are stored (`trainee_tracks`), the modules, the post and
 * the PSE are read from the trainings and the missions. The cases of
 * `__tests__/trainees.test.ts` are the reference of the rule; the database
 * side is `services/trainees.ts`. Days are calendar days at 00:00 UTC.
 */

/** Core module asked of trainees only (« Gestes qui sauvent »). */
const TRAINEE_ONLY_CODE = "GQS";

/** Core codes expected of a person: without the GQS when she is not a trainee. */
export function coreCodesFor(codes: readonly string[], trainee: boolean): string[] {
  return codes.filter((code) => trainee || code !== TRAINEE_ONLY_CODE);
}

/** A line of a module or of the PSE. */
export interface StepRecord {
  id: string;
  result: TrainingResult;
  date: Date | null;
  expiresAt: Date | null;
  cancelledAt: Date | null;
  session: { id: string; startDate: Date; endDate: Date | null; cancelledAt: Date | null } | null;
}

/** A line of a mission. */
export interface TraineePost {
  state: MissionAttendanceState;
  role: MissionRole;
  removedAt: Date | null;
  mission: { id: string; type: MissionType; name: string; date: Date; cancelledAt: Date | null };
}

export interface TraineeInput {
  /** Every core reference, in the order of the setting; an inactive one is ignored. */
  modules: readonly {
    referenceId: string;
    code: string;
    label: string;
    active: boolean;
    records: readonly StepRecord[];
  }[];
  /** She comes back and her candidacy is still open. */
  arrivalOpen: boolean;
  gearPlannedOn: Date | null;
  gearDoneOn: Date | null;
  posts: readonly TraineePost[];
  /** Lines of the PSE (PSE, PSE1, PSE2). */
  pse: readonly StepRecord[];
}

export type StepState = "DONE" | "PLANNED" | "MISSING";

export interface ModuleStep {
  referenceId: string;
  code: string;
  label: string;
  /**
   * `TO_CONFIRM`: a declared diploma, not checked yet (« Diplôme à confirmer »).
   * The module is still missing.
   */
  state: StepState | "TO_CONFIRM";
  /** Day obtained or declared (null: unknown), or planned. */
  on: Date | null;
  /** Planned or to confirm: the line, to enter its result. */
  recordId: string | null;
  /** Planned, and the last day is over. */
  awaitsResult: boolean;
}

export interface PostStep {
  state: StepState;
  on: Date | null;
  missionId: string | null;
  name: string | null;
  /**
   * Missing, but she is still « Inscrit » on this post, which is over: its
   * presence is to confirm before looking for another one.
   */
  awaitsPresence?: boolean;
}

export interface PseStep {
  state: "DONE" | "REGISTERED" | "MISSING";
  on: Date | null;
  /** The registration, to enter its result. */
  recordId: string | null;
  sessionId: string | null;
  /** Registered, and the last day is over. */
  awaitsResult: boolean;
}

export type MissingStep =
  | { kind: "MODULE"; referenceId: string; code: string; label: string }
  | { kind: "GEAR" }
  | { kind: "POST" }
  /** She comes back with her NIVOL, her candidacy is open. */
  | { kind: "ARRIVAL" };

/** The action offered, in this order: the first one that waits for somebody. */
export type NextStep = "MODULE" | "GEAR" | "POST" | "PSE_RESULT" | "ARRIVAL" | "PSE" | "VIEW";

export interface TraineeSteps {
  modules: ModuleStep[];
  gear: { state: StepState; on: Date | null };
  post: PostStep;
  pse: PseStep;
  /** What keeps her from registering for the PSE: a planned gear or post does too. */
  missing: MissingStep[];
  ready: boolean;
  next: NextStep;
}

const byTime = (a: Date, b: Date) => a.getTime() - b.getTime();

/** The pass that counts, when it is valid on `day`. */
function validPass(records: readonly StepRecord[], day: Date): { on: Date | null } | null {
  const state = trainingState(records, day, 0);
  return isValidState(state.status) ? { on: state.obtainedAt } : null;
}

/**
 * The line without a result on a date that stands: the next one, otherwise the
 * latest one past, which waits for its result, unless she failed or missed a
 * later date. To confirm without a session: a declared diploma, no registration.
 */
function datedLine(records: readonly StepRecord[], day: Date) {
  const live = records.flatMap((record) => {
    if (record.cancelledAt || record.session?.cancelledAt) return [];
    const on = record.session?.startDate ?? record.date;
    if (!on) return [];
    return [{ record, on, past: (record.session?.endDate ?? on).getTime() < day.getTime() }];
  });
  const missed = live.filter(({ record: r }) => r.result === "FAILED" || r.result === "ABSENT");
  const dated = live
    .filter(
      ({ record: r, on, past }) =>
        (r.result === "REGISTERED" || (r.result === "TO_CONFIRM" && r.session !== null)) &&
        !(past && missed.some((m) => m.on.getTime() > on.getTime())),
    )
    .sort((a, b) => byTime(a.on, b.on));
  return dated.find((l) => !l.past) ?? dated.at(-1) ?? null;
}

/** A diploma she declared, still worth something, that nobody has checked. */
const declaredLine = (records: readonly StepRecord[], day: Date) =>
  records.find(
    (r) =>
      r.result === "TO_CONFIRM" &&
      r.session === null &&
      r.cancelledAt === null &&
      (r.expiresAt === null || r.expiresAt.getTime() >= day.getTime()),
  );

/** Her lines as a trainee on the posts that stand, oldest first. */
const livePosts = (posts: readonly TraineePost[]) =>
  posts
    .filter(
      (p) =>
        p.role === "TRAINEE" &&
        p.removedAt === null &&
        p.mission.type === "POSTE" &&
        p.mission.cancelledAt === null,
    )
    .sort((a, b) => byTime(a.mission.date, b.mission.date));

function postStep(posts: readonly TraineePost[], day: Date): PostStep {
  const lines = livePosts(posts);
  const step = (state: StepState, line: TraineePost): PostStep => ({
    state,
    on: line.mission.date,
    missionId: line.mission.id,
    name: line.mission.name,
  });
  const done = lines.find(
    (p) => p.state === "PRESENT" && p.mission.date.getTime() <= day.getTime(),
  );
  if (done) return step("DONE", done);
  const planned = lines.find(
    (p) => p.state === "REGISTERED" && p.mission.date.getTime() >= day.getTime(),
  );
  if (planned) return step("PLANNED", planned);
  const over = lines.findLast((p) => p.state === "REGISTERED");
  if (over) return { ...step("MISSING", over), awaitsPresence: true };
  return { state: "MISSING", on: null, missionId: null, name: null };
}

function pseStep(records: readonly StepRecord[], day: Date): PseStep {
  const none = { recordId: null, sessionId: null, awaitsResult: false };
  const pass = validPass(records, day);
  if (pass) return { state: "DONE", on: pass.on, ...none };
  const line = datedLine(records, day);
  if (!line) return { state: "MISSING", on: null, ...none };
  return {
    state: "REGISTERED",
    on: line.on,
    recordId: line.record.id,
    sessionId: line.record.session?.id ?? null,
    awaitsResult: line.past,
  };
}

/** « Placer »: the gear is done, and no post is taken nor waits for its presence. */
export const postToFind = ({ gear, post }: Pick<TraineeSteps, "gear" | "post">): boolean =>
  gear.state === "DONE" && post.state === "MISSING" && !post.awaitsPresence;

/** What to do next, once told whether every module is done or dated. */
export function nextStep(
  { gear, post, pse, missing, ready }: Omit<TraineeSteps, "modules" | "next">,
  modulesInOrder: boolean,
): NextStep {
  if (!modulesInOrder) return "MODULE";
  if (gear.state === "MISSING") return "GEAR";
  // The post comes after the gear.
  if (postToFind({ gear, post })) return "POST";
  if (pse.awaitsResult) return "PSE_RESULT";
  if (missing.some((m) => m.kind === "ARRIVAL")) return "ARRIVAL";
  if (ready && pse.state === "MISSING") return "PSE";
  return "VIEW";
}

/** « Découverte du matériel », as the screens show it: done, otherwise planned. */
export function gearStep(track: {
  gearPlannedOn: Date | null;
  gearDoneOn: Date | null;
}): TraineeSteps["gear"] {
  if (track.gearDoneOn) return { state: "DONE", on: track.gearDoneOn };
  return { state: track.gearPlannedOn ? "PLANNED" : "MISSING", on: track.gearPlannedOn };
}

/** Every step of a trainee on `day`, what is missing and what to do next. */
export function traineeSteps(input: TraineeInput, day: Date): TraineeSteps {
  const modules = input.modules
    .filter((m) => m.active)
    .map(({ referenceId, code, label, records }): ModuleStep => {
      const reference = { referenceId, code, label, awaitsResult: false };
      const pass = validPass(records, day);
      if (pass) return { ...reference, state: "DONE", on: pass.on, recordId: null };
      const line = datedLine(records, day);
      if (line)
        return {
          ...reference,
          state: "PLANNED",
          on: line.on,
          recordId: line.record.id,
          awaitsResult: line.past,
        };
      const declared = declaredLine(records, day);
      if (declared)
        return { ...reference, state: "TO_CONFIRM", on: declared.date, recordId: declared.id };
      return { ...reference, state: "MISSING", on: null, recordId: null };
    });
  const gear = gearStep(input);
  const post = postStep(input.posts, day);
  const pse = pseStep(input.pse, day);

  const missing: MissingStep[] = modules.flatMap(({ referenceId, code, label, state }) =>
    state === "MISSING" || state === "TO_CONFIRM"
      ? [{ kind: "MODULE" as const, referenceId, code, label }]
      : [],
  );
  const modulesInOrder = missing.length === 0;
  if (gear.state !== "DONE") missing.push({ kind: "GEAR" });
  if (post.state !== "DONE") missing.push({ kind: "POST" });
  if (input.arrivalOpen) missing.push({ kind: "ARRIVAL" });
  const ready = missing.length === 0;

  const next = nextStep({ gear, post, pse, missing, ready }, modulesInOrder);
  return { modules, gear, post, pse, missing, ready, next };
}

/**
 * Somebody who cannot be registered for the PSE yet. `NIVOL`: a candidate, who
 * has none.
 */
export interface PseBlock {
  personId: string;
  name: string;
  missing: (MissingStep | { kind: "NIVOL" })[];
}

/** Names of what is missing, as the screens say them. */
export function missingNames(missing: PseBlock["missing"]): string[] {
  return missing.map((step) => {
    switch (step.kind) {
      case "MODULE":
        // The usual short code, or the label when nobody says the code (I_GQS).
        return step.code.includes("_") ? step.label : step.code;
      case "GEAR":
        return "matériel";
      case "POST":
        return "poste de secours";
      case "NIVOL":
        return "NIVOL";
      case "ARRIVAL":
        return "arrivée";
    }
  });
}

/** The refusal, one sentence per person: the same on every path to the PSE. */
export function pseRefusal(blocks: readonly PseBlock[]): string {
  return blocks
    .map(({ name, missing }) => {
      if (missing.some((m) => m.kind === "NIVOL"))
        return `${name} n'a pas encore son NIVOL. L'inscription au PSE vient après.`;
      const refused = `${name} ne peut pas encore s'inscrire au PSE.`;
      return missing.some((m) => m.kind === "ARRIVAL")
        ? `${refused} Termine d'abord son arrivée.`
        : `${refused} Il manque : ${missingNames(missing).join(", ")}.`;
    })
    .join(" ");
}
