import type { CandidacyStage, FollowUpKind } from "@/generated/prisma/enums";
import { formatDayInWords } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { todoHref } from "@/lib/todayAddresses";
import { addDaysIso, isoDay, todoGroup, type TodoGroup } from "@/lib/todos";
import { dateKey, formationsHref } from "@/lib/trainingAddresses";
import type { LoadedAlert } from "./alerts/load";
import {
  ALERT_CODES,
  ALERT_PRIORITIES,
  ALERT_RULES,
  type AlertCode,
  type AlertPriority,
} from "./alerts/rules";
import { DEFAULT_NEXT_ACTIONS } from "./candidacy/rules";
import { missingNames, nextStep, type NextStep, type TraineeSteps } from "./trainees";

/**
 * « Aujourd'hui », pure part. What has a day is a **line**, with the button
 * that settles it; what has none is a **correction**, computed by the alerts.
 * One fact is told once: a line lists the alerts it tells (`tells`), and these
 * are not corrections as well. Nothing is left out by the name of its rule: an
 * alert that no line tells always stays visible.
 *
 * Days are `AAAA-MM-JJ`, in Paris. The database side, which also decides what
 * is « mine », is `services/today.ts`.
 */

export type LineKind = "TODO" | "POINT" | "ARRIVAL" | "RESULT" | "ATTENDANCE" | "PAUSE" | "GEAR";
export type LineGroup = Extract<TodoGroup, "overdue" | "today" | "week">;

/** An alert that a line already tells. */
export interface ToldAlert {
  personId: string;
  code: AlertCode;
  referenceId: string | null;
}

export interface TodayLine {
  key: string;
  kind: LineKind;
  /** `AAAA-MM-JJ`. */
  day: string;
  group: LineGroup;
  title: string;
  /** Empty for a task of mine alone. */
  reason: string;
  /** Where the title leads. */
  href: string;
  action: LineAction;
  tells: ToldAlert[];
}

/** The button of a line: an address, or what its dialog needs. */
export type LineAction =
  | { type: "link"; label: string; href: string }
  | { type: "todo"; label: string; todoId: string }
  /** `PointDialog`. */
  | { type: "point"; label: string; point: PointFact }
  /** `ArrivalDialog`, then `planCandidacyReminder`; `followUpAt` is the date seen. */
  | {
      type: "arrival";
      label: string;
      candidacyId: string;
      ref: string;
      name: string;
      stage: CandidacyStage;
      phone: string | null;
      email: string | null;
      nextAction: string | null;
      followUpAt: string | null;
    }
  /** `ValidateTraining`. */
  | {
      type: "result";
      label: string;
      recordId: string;
      code: string;
      name: string;
      start: string;
      day: string;
      comesBack: boolean;
    }
  /** `StatusDialog`. */
  | {
      type: "pause";
      label: string;
      person: { id: string; status: "PAUSED"; nivol: string | null; legacyImport: boolean };
    }
  /** Dialog of the gear (`setGear`). */
  | {
      type: "gear";
      label: string;
      personId: string;
      ref: string;
      name: string;
      plannedOn: string;
    };

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

interface PersonFact {
  personId: string;
  ref: string;
  name: string;
}

/** An open task of my list. */
export interface TodoFact {
  id: string;
  title: string;
  dueDate: string;
  /** My own order. */
  position: number;
  /** Who put it in my list; null when I did. */
  assignedBy: string | null;
  project: string | null;
  person: { name: string } | null;
}

/** The earliest open point of somebody: a row of `PointDialog`. */
export interface PointFact extends PersonFact {
  id: string;
  kind: FollowUpKind;
  scheduledAt: Date;
  /** Who follows her: a name, « toi », or nobody. */
  owner: string | null;
  phone: string | null;
  email: string | null;
  otherOpenAt: Date | null;
}

export interface ArrivalFacts extends PersonFact {
  phone: string | null;
  email: string | null;
  /** Day her dossier was signed, while it waits for the countersignature. */
  signedOn: string | null;
  /** Her open candidacy. */
  candidacy: {
    id: string;
    stage: CandidacyStage;
    nextAction: string | null;
    followUpAt: string | null;
    lastActionOn: string;
  } | null;
  /** When the link of her dossier was sent, while it is not signed. */
  linkSentAt: Date | null;
  /** Days of the two reminder rules; null when the rule is not active. */
  delays: { unsigned: number | null; idle: number | null };
}

/** A date with a missing result, and the people who wait for it (never empty). */
export interface ResultFact {
  /** Null: an imported date, not opened yet. */
  sessionId: string | null;
  referenceId: string;
  code: string;
  start: string;
  lastDay: string;
  people: (PersonFact & { recordId: string; comesBack: boolean })[];
}

export interface MissionFact {
  id: string;
  name: string;
  date: string;
  /** People still « Inscrit ». */
  registered: number;
}

export interface PauseFact extends PersonFact {
  until: string;
  nivol: string | null;
  legacyImport: boolean;
}

export interface GearFact extends PersonFact {
  plannedOn: string;
}

/** What is mine. */
export interface TodayFacts {
  todos: readonly TodoFact[];
  points: readonly PointFact[];
  arrivals: readonly ArrivalFacts[];
  results: readonly ResultFact[];
  missions: readonly MissionFact[];
  pauses: readonly PauseFact[];
  gears: readonly GearFact[];
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const inWords = (date: Date, today: string, weekday = false) =>
  formatDayInWords(date, dateOf(today), { weekday });
const isListed = (group: TodoGroup): group is LineGroup => group !== "later" && group !== "noDate";
const traineeHref = (ref: string) => `/parcours/stagiaires/${ref}`;

export interface ArrivalReason {
  kind: "COUNTERSIGN" | "FOLLOW_UP" | "UNSIGNED" | "IDLE";
  /** The earliest day among the reasons that apply. */
  day: string;
  text: string;
}

/**
 * Why somebody who arrives needs an action, the first reason that applies: to
 * countersign, the reminder that comes by Sunday, a dossier sent and not
 * signed, a candidacy without action. A reminder to come silences the last two.
 */
export function arrivalReason(input: ArrivalFacts, today: string): ArrivalReason | null {
  const { signedOn, candidacy, linkSentAt, delays } = input;
  const reasons: ArrivalReason[] = [];
  if (signedOn)
    reasons.push({ kind: "COUNTERSIGN", day: signedOn, text: "Dossier signé, à contresigner" });
  if (candidacy) {
    const { followUpAt, stage, nextAction, lastActionOn } = candidacy;
    if (followUpAt && isListed(todoGroup(followUpAt, today)))
      reasons.push({
        kind: "FOLLOW_UP",
        day: followUpAt,
        text: nextAction ?? DEFAULT_NEXT_ACTIONS[stage] ?? "Candidat à relancer",
      });
    if (!followUpAt || followUpAt < today) {
      if (linkSentAt && delays.unsigned !== null) {
        // The first day the reminder fires: the whole delay is over (`dossierLinksUnsigned`).
        const over = linkSentAt.getTime() + delays.unsigned * DAY_MS;
        const day = isoDay(new Date(Math.ceil(over / DAY_MS) * DAY_MS));
        if (day <= today)
          reasons.push({
            kind: "UNSIGNED",
            day,
            text: `Dossier envoyé le ${inWords(linkSentAt, today)}, pas encore signé`,
          });
      }
      if (delays.idle !== null) {
        const day = addDaysIso(lastActionOn, delays.idle);
        if (day <= today)
          reasons.push({
            kind: "IDLE",
            day,
            text: `Rien depuis le ${inWords(dateOf(lastActionOn), today)}`,
          });
      }
    }
  }
  const [first] = reasons;
  if (!first) return null;
  return { ...first, day: reasons.reduce((min, r) => (r.day < min ? r.day : min), first.day) };
}

type Draft = Omit<TodayLine, "group">;
const tell = (personId: string, code: AlertCode, referenceId: string | null = null) => ({
  personId,
  code,
  referenceId,
});

const todoLine = (t: TodoFact): Draft => ({
  key: `todo:${t.id}`,
  kind: "TODO",
  day: t.dueDate,
  title: t.title,
  reason: [t.assignedBy && `Confiée par ${t.assignedBy}`, t.project, t.person?.name]
    .filter(Boolean)
    .join(", "),
  href: todoHref(t.id),
  action: { type: "todo", label: "Terminer", todoId: t.id },
  tells: [],
});

const pointLine = (p: PointFact): Draft => ({
  key: `point:${p.personId}`,
  kind: "POINT",
  day: isoDay(p.scheduledAt),
  title: p.name,
  reason: `${FOLLOW_UP_KIND_LABELS[p.kind]}${p.owner ? `, avec ${p.owner}` : ""}`,
  href: personHref(p.ref, "suivi"),
  action: { type: "point", label: "Noter", point: p },
  tells: [tell(p.personId, "FOLLOW_UP_OVERDUE")],
});

const countersignHref = (ref: string) => `/benevoles/${ref}/dossier/contresigner`;

/** The button of an arrival: of its line, and of its row in « Candidats ». */
function arrivalAction(a: ArrivalFacts): LineAction {
  if (a.signedOn || !a.candidacy)
    return { type: "link", label: "Contresigner", href: countersignHref(a.ref) };
  if (a.candidacy.stage === "GAIA")
    return { type: "link", label: "Ajouter le NIVOL", href: personHref(a.ref, "arrivee") };
  const { id: candidacyId, stage, nextAction, followUpAt } = a.candidacy;
  const { ref, name, phone, email } = a;
  return {
    type: "arrival",
    label: stage === "FILE" ? "Relancer" : "Appeler",
    ...{ candidacyId, ref, name, stage, phone, email, nextAction, followUpAt },
  };
}

/** The next step of a candidate, in « Candidats ». */
export interface CandidateStep {
  action: LineAction;
  /** What her window says under her name. */
  reason: string;
  /** Late, or for today. */
  due: boolean;
  /** Her signed dossier waits for the countersignature. */
  signed: boolean;
}

/** Once she is engaged, what comes next is to send her the dossier, unless her row says otherwise. */
const sendsDossier = ({ signedOn, candidacy }: ArrivalFacts) =>
  !signedOn &&
  candidacy?.stage === "CONFIRMED" &&
  /^envoyer\b.*\bdossier\b/i.test(
    (candidacy.nextAction ?? DEFAULT_NEXT_ACTIONS.CONFIRMED ?? "").trim(),
  );

/**
 * The button says the same step as the row. Apart from the dossier to send, it
 * is the one of her line in « Aujourd'hui », which only knows how to call her.
 */
export function candidateStep(a: ArrivalFacts, today: string): CandidateStep {
  const reason = arrivalReason(a, today);
  const stage = a.candidacy?.stage;
  return {
    action: sendsDossier(a)
      ? { type: "link", label: "Envoyer", href: personHref(a.ref, "arrivee") }
      : arrivalAction(a),
    reason:
      reason?.text ??
      a.candidacy?.nextAction ??
      (stage && DEFAULT_NEXT_ACTIONS[stage]) ??
      "Candidat à relancer",
    due: reason !== null && reason.day <= today,
    signed: a.signedOn !== null,
  };
}

function arrivalLine(a: ArrivalFacts, today: string): Draft[] {
  const reason = arrivalReason(a, today);
  if (!reason) return [];
  return [
    {
      key: `arrival:${a.personId}`,
      kind: "ARRIVAL",
      day: reason.day,
      title: a.name,
      reason: reason.text,
      href: reason.kind === "COUNTERSIGN" ? countersignHref(a.ref) : personHref(a.ref, "arrivee"),
      action: arrivalAction(a),
      tells: [tell(a.personId, "CANDIDACY_FOLLOW_UP_LATE")],
    },
  ];
}

function resultLine(r: ResultFact, today: string): Draft[] {
  const [first, second] = r.people;
  // Before its last day, a date is not something to do.
  if (!first || r.lastDay > today) return [];
  const href = r.sessionId
    ? `/formations/sessions/${r.sessionId}`
    : formationsHref({ date: dateKey({ ...r, startDate: dateOf(r.start) }) });
  const common = {
    key: `result:${r.sessionId ?? `${r.referenceId}|${r.start}`}`,
    kind: "RESULT" as const,
    day: r.lastDay,
    href,
    tells: r.people.flatMap(({ personId }) =>
      (["RESULT_PENDING", "TRAINING_EXPIRED", "TRAINING_EXPIRING"] as const).map((code) =>
        tell(personId, code, r.referenceId),
      ),
    ),
  };
  if (second)
    return [
      {
        ...common,
        title: `Résultats ${r.code}`,
        reason: `${String(r.people.length)} inscrits`,
        action: { type: "link", label: "Saisir", href },
      },
    ];
  const { recordId, name, comesBack } = first;
  return [
    {
      ...common,
      title: name,
      reason: `${r.code}, résultat à saisir`,
      action: {
        type: "result",
        label: "Valider",
        ...{ recordId, code: r.code, name, start: r.start, day: r.lastDay, comesBack },
      },
    },
  ];
}

function missionLine(m: MissionFact, today: string): Draft[] {
  if (m.date > today) return [];
  const href = `/benevoles/missions/${m.id}`;
  return [
    {
      key: `mission:${m.id}`,
      kind: "ATTENDANCE",
      day: m.date,
      title: m.name,
      reason: `${String(m.registered)} ${m.registered > 1 ? "présences" : "présence"} à confirmer`,
      href,
      action: { type: "link", label: "Confirmer", href },
      tells: [],
    },
  ];
}

const pauseLine = (p: PauseFact, today: string): Draft => ({
  key: `pause:${p.personId}`,
  kind: "PAUSE",
  day: p.until,
  title: p.name,
  reason: `Retour de pause prévu ${inWords(dateOf(p.until), today, true)}`,
  href: personHref(p.ref, "apercu"),
  action: {
    type: "pause",
    label: "Changer le statut",
    person: { id: p.personId, status: "PAUSED", nivol: p.nivol, legacyImport: p.legacyImport },
  },
  tells: [tell(p.personId, "PAUSE_RETURN_PASSED")],
});

const gearLine = ({ personId, ref, name, plannedOn }: GearFact): Draft => ({
  key: `gear:${personId}`,
  kind: "GEAR",
  day: plannedOn,
  title: name,
  reason: "Découverte du matériel",
  href: traineeHref(ref),
  action: { type: "gear", label: "Valider", personId, ref, name, plannedOn },
  tells: [],
});

/**
 * The lines of « Ma liste », up to Sunday, oldest first. Same day: tasks in my
 * own order, then the others by name.
 */
export function buildLines(facts: TodayFacts, today: string): TodayLine[] {
  const todos = [...facts.todos].sort((a, b) => a.position - b.position).map(todoLine);
  const others = [
    ...facts.points.map(pointLine),
    ...facts.arrivals.flatMap((a) => arrivalLine(a, today)),
    ...facts.results.flatMap((r) => resultLine(r, today)),
    ...facts.missions.flatMap((m) => missionLine(m, today)),
    ...facts.pauses.map((p) => pauseLine(p, today)),
    ...facts.gears.map(gearLine),
  ].sort((a, b) => a.title.localeCompare(b.title, "fr") || a.key.localeCompare(b.key));
  return [...todos, ...others]
    .flatMap((line): TodayLine[] => {
      const group = todoGroup(line.day, today);
      return isListed(group) ? [{ ...line, group }] : [];
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------

/** « Stagiaires, prochaine étape »: not an alert, so it has its own code. */
export type CorrectionCode = AlertCode | "TRAINEE";

export type CorrectionAction =
  | { type: "link"; label: string; href: string }
  /** `NivolDialog`. */
  | { type: "nivol"; label: string; nivol: string | null }
  /** `B3SeenButton`. */
  | { type: "b3"; label: string };

export interface CorrectionRow {
  key: string;
  code: CorrectionCode;
  /** Of its alert; a trainee takes the highest one she replaces. */
  priority: AlertPriority;
  /** Null for an alert on the reference list. */
  personId: string | null;
  referenceId: string | null;
  /** Filter « Mes candidats ». */
  ownerId: string | null;
  subject: string;
  message: string;
  /** Where the name leads. */
  href: string;
  action: CorrectionAction;
}

export interface CorrectionGroup {
  code: CorrectionCode;
  label: string;
  /** The highest of its rows. */
  priority: AlertPriority;
  rows: CorrectionRow[];
}

/** Somebody in a track, with her steps (`traineeBoard`). */
export interface TraineeStep {
  personId: string;
  ref: string;
  name: string;
  /** Owner of her open candidacy, or of the latest one (« Mes candidats »). */
  ownerId: string | null;
  steps: TraineeSteps;
}

/** Priority of a trainee, unless a module of hers has expired. */
const TRAINEE_PRIORITY: AlertPriority = ALERT_RULES.CORE_INCOMPLETE.priority;

/** Words of lot 6. The other steps have a date, or a result to enter. */
const TRAINEE_WORDS: Partial<Record<NextStep, string>> = {
  MODULE: "Inscrire",
  GEAR: "Fixer",
  POST: "Placer",
  ARRIVAL: "Finir l'arrivée",
  PSE: "Inscrire au PSE",
};

/** Word of the button of an alert; « Voir » for the others. */
const ALERT_WORDS: Partial<Record<AlertCode, string>> = {
  TRAINING_EXPIRED: "Inscrire",
  TRAINING_EXPIRING: "Inscrire",
  PREREQUISITE_MISSING: "Inscrire",
  COMPANION_MISSING: "Inscrire",
  COURSE_WITHOUT_BASE: "Vérifier",
  COURSE_DUE: "Inscrire",
  CORE_INCOMPLETE: "Inscrire",
  MINOR_NO_PARENTAL_AUTH: "Compléter",
  PROFILE_INCOMPLETE: "Compléter",
  ERASURE_PENDING: "Voir l'arrivée",
};

function alertAction(alert: LoadedAlert): CorrectionAction {
  if (alert.code === "NIVOL_INVALID") {
    return { type: "nivol", label: "Corriger", nivol: alert.nivol };
  }
  if (alert.code === "B3_DUE") return { type: "b3", label: "B3 vu" };
  const href = alert.code === "PURGE_DUE" ? "/admin/purge" : alert.href;
  return { type: "link", label: ALERT_WORDS[alert.code] ?? "Voir", href };
}

const alertKey = (a: { personId: string | null; code: AlertCode; referenceId: string | null }) =>
  `${a.code}|${a.personId ?? ""}|${a.referenceId ?? ""}`;

const alertRow = (alert: LoadedAlert): CorrectionRow => ({
  key: alertKey(alert),
  code: alert.code,
  priority: alert.priority,
  personId: alert.personId,
  referenceId: alert.referenceId,
  ownerId: alert.ownerId,
  subject: alert.subject,
  message: alert.message,
  href: alert.href,
  action: alertAction(alert),
});

/**
 * The next step of a trainee without a date; null when nothing waits for
 * somebody, or when her arrival, all that is left, is told in `told`.
 * `modules`: those the row names; none when it is about another step. One that
 * an alert of `shown` says expired gives the row its priority, and is said so.
 */
function traineeRow(
  { personId, ref, name, ownerId, steps }: TraineeStep,
  told: ReadonlySet<string>,
  shown: ReadonlySet<string>,
): { row: CorrectionRow; modules: string[] } | null {
  // A declared diploma may be a result that one of my lines already asks for.
  const missing = steps.missing.flatMap((m) =>
    m.kind === "MODULE" && !told.has(resultKey(personId, m.referenceId)) ? [m] : [],
  );
  const step = nextStep(steps, missing.length === 0);
  const label = TRAINEE_WORDS[step];
  if (!label || (step === "ARRIVAL" && told.has(arrivalKey(personId)))) return null;
  const href = traineeHref(ref);
  const isExpired = ({ referenceId }: { referenceId: string }) =>
    shown.has(alertKey(tell(personId, "TRAINING_EXPIRED", referenceId)));
  const expired = step === "MODULE" ? missing.filter(isExpired) : [];
  const row: CorrectionRow = {
    key: `TRAINEE|${personId}`,
    code: "TRAINEE",
    priority: expired.length > 0 ? ALERT_RULES.TRAINING_EXPIRED.priority : TRAINEE_PRIORITY,
    personId,
    referenceId: null,
    ownerId,
    subject: name,
    message: traineeMessage(step, missing, expired, steps),
    href,
    action: {
      type: "link",
      label,
      href: step === "ARRIVAL" ? personHref(ref, "arrivee") : href,
    },
  };
  return { row, modules: step === "MODULE" ? missing.map((m) => m.referenceId) : [] };
}

/** The alerts that say of a core module what the row of a trainee says. */
const moduleAlerts = (personId: string, referenceId: string) =>
  [
    tell(personId, "CORE_INCOMPLETE"),
    tell(personId, "TRAINING_EXPIRED", referenceId),
    tell(personId, "TRAINING_EXPIRING", referenceId),
  ].map(alertKey);

type MissingModule = Extract<TraineeSteps["missing"][number], { kind: "MODULE" }>;

function traineeMessage(
  step: NextStep,
  missing: MissingModule[],
  expired: readonly MissingModule[],
  { modules, pse }: TraineeSteps,
): string {
  if (step === "GEAR") return "Découverte du matériel, sans date.";
  if (step === "POST") return "Poste de secours à trouver.";
  if (step === "ARRIVAL") return "Arrivée à finir avant le PSE.";
  if (step === "PSE") return "Tout est fait. Reste l'inscription au PSE.";
  if (expired.length > 0) {
    const others = missingNames(missing.filter((m) => !expired.includes(m))).join(", ");
    return [
      `Formation${expired.length > 1 ? "s expirées" : " expirée"} : ${missingNames([...expired]).join(", ")}.`,
      ...(others ? [`Manque : ${others}.`] : []),
      ...(pse.state === "REGISTERED" ? ["Son inscription au PSE est à vérifier."] : []),
    ].join(" ");
  }
  const names = missingNames(missing).join(", ");
  if (pse.state === "REGISTERED")
    return `${names} ${missing.length > 1 ? "n'ont" : "n'a"} plus de date. Son inscription au PSE est à vérifier.`;
  const [first] = missing;
  const declared = modules.find((m) => m.referenceId === first?.referenceId);
  if (missing.length === 1 && declared?.state === "TO_CONFIRM")
    return `${names} : diplôme à confirmer.`;
  return `Manque : ${names}.`;
}

const resultKey = (personId: string, referenceId: string) =>
  alertKey({ personId, code: "RESULT_PENDING", referenceId });

/** What a line « arrival » tells, or the alert of her late reminder. */
const arrivalKey = (personId: string) =>
  alertKey({ personId, code: "CANDIDACY_FOLLOW_UP_LATE", referenceId: null });

const lateArrivals = (alerts: readonly LoadedAlert[]) =>
  alerts.filter((a) => a.code === "CANDIDACY_FOLLOW_UP_LATE").map(alertKey);

/** Every module is done, still to come, or waits for a result that is told. */
const modulesSettled = (
  { personId, steps }: TraineeStep,
  resultTold: ReadonlySet<string>,
  today: string,
) =>
  steps.modules.every(
    (m) =>
      m.state !== "PLANNED" ||
      (m.on !== null && isoDay(m.on) >= today) ||
      resultTold.has(resultKey(personId, m.referenceId)),
  );

const rank = (priority: AlertPriority) => ALERT_PRIORITIES.indexOf(priority);
const byPriority = (a: { priority: AlertPriority }, b: { priority: AlertPriority }) =>
  rank(a.priority) - rank(b.priority);

/** The groups with the rows that `keep` accepts; an empty group goes. */
export const keptRows = (
  groups: readonly CorrectionGroup[],
  keep: (row: CorrectionRow) => boolean,
): CorrectionGroup[] => grouped(groups.flatMap((g) => g.rows).filter(keep));

/**
 * By rule, in the order of priority; same rule: the order the alerts came in
 * (`sortAlerts`), by name, and the most urgent trainees first.
 */
function grouped(rows: readonly CorrectionRow[]): CorrectionGroup[] {
  const byCode = Map.groupBy(rows, (r) => r.code);
  // The rules are declared by priority; the trainees come where they replace an alert.
  const order = ALERT_CODES.flatMap((code): CorrectionCode[] =>
    code === "CORE_INCOMPLETE" ? [code, "TRAINEE"] : [code],
  );
  return order
    .flatMap((code): CorrectionGroup[] => {
      const found = byCode.get(code)?.toSorted(byPriority);
      if (!found?.[0]) return [];
      const label = code === "TRAINEE" ? "Stagiaires, prochaine étape" : ALERT_RULES[code].label;
      return [{ code, label, priority: found[0].priority, rows: found }];
    })
    .sort(byPriority);
}

const toldBy = (lines: readonly TodayLine[]) =>
  new Set(lines.flatMap((line) => line.tells.map(alertKey)));

/**
 * What there is to correct for me: my alerts, minus those that my lines tell,
 * and my trainees whose next step has no date. A trainee has one row. When it
 * names the modules to plan, it replaces « Tronc commun incomplet » and the
 * expiry of these modules. Otherwise « Tronc commun incomplet » leaves only
 * once every module is done, still to come, or waits for a result that is told.
 */
export function corrections(
  alerts: readonly LoadedAlert[],
  lines: readonly TodayLine[],
  trainees: readonly TraineeStep[],
  today: string,
): CorrectionGroup[] {
  const told = toldBy(lines);
  const shown = new Set(alerts.map(alertKey));
  const arrivals = new Set([...told, ...lateArrivals(alerts)]);
  const steps = trainees.flatMap((t) => traineeRow(t, arrivals, shown) ?? []);
  const byRows = new Set(
    steps.flatMap(({ row, modules }) =>
      modules.flatMap((id) => (row.personId ? moduleAlerts(row.personId, id) : [])),
    ),
  );
  const results = new Set([...told, ...shown]);
  const settled = new Set(
    trainees
      .filter((t) => modulesSettled(t, results, today))
      .map((t) => alertKey(tell(t.personId, "CORE_INCOMPLETE"))),
  );
  const left = alerts.filter((a) => ![told, byRows, settled].some((keys) => keys.has(alertKey(a))));
  return grouped([...left.map(alertRow), ...steps.map((s) => s.row)]);
}

/**
 * « Toutes », or a view by rule or person: every matching alert, those told by
 * a line included, so that an old link finds what it found. A trainee has her
 * row, unless these alerts already name every module it is about.
 */
export function matchingCorrections(
  alerts: readonly LoadedAlert[],
  trainees: readonly TraineeStep[],
): CorrectionGroup[] {
  const shown = new Set(alerts.map(alertKey));
  const steps = trainees.flatMap((t) => {
    const step = traineeRow(t, new Set(lateArrivals(alerts)), shown);
    if (!step) return [];
    const { row, modules } = step;
    const told = (id: string) => moduleAlerts(t.personId, id).some((key) => shown.has(key));
    return modules.length > 0 && modules.every(told) ? [] : [row];
  });
  return grouped([...alerts.map(alertRow), ...steps]);
}
