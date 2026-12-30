import type { PersonStatus, TrainingResult } from "@/generated/prisma/enums";
import { MAJORITY_AGE } from "@/lib/age";
import { formatDate } from "@/lib/dates";
import { NIVOL_PATTERN } from "@/lib/nivol";
import { personHref, type PersonPlace } from "@/lib/personTabs";
import { skillLabel } from "@/lib/skillLabel";
import type { OverdueErasure } from "../erasure";
import type { AlertTopic } from "../policy/alerts";
import {
  ASKED_COURSES,
  heldStates,
  isValidState,
  KEEPS_ALIVE,
  type HeldState,
  type RecordFact,
} from "../qualification";
import { b3Due } from "../statusRules";

/**
 * Alert engine, pure part (step 12, docs/alertes.md). An alert is a quality
 * check **computed** on the data of the moment: it disappears as soon as the
 * data is corrected. Nothing is stored.
 */

export type AlertPriority = "HIGH" | "MEDIUM" | "LOW" | "INFO";

export const ALERT_PRIORITIES: readonly AlertPriority[] = ["HIGH", "MEDIUM", "LOW", "INFO"];

export const ALERT_PRIORITY_LABELS: Record<AlertPriority, string> = {
  HIGH: "Haute",
  MEDIUM: "Moyenne",
  LOW: "Basse",
  INFO: "Info",
};

export interface AlertRuleDef {
  priority: AlertPriority;
  topic: AlertTopic;
  label: string;
  /** Place of the person page where the alert is corrected. */
  place: PersonPlace;
}

export const ALERT_RULES = {
  TRAINING_EXPIRED: {
    priority: "HIGH",
    topic: "training",
    label: "Formation expirée",
    place: "formations",
  },
  MINOR_FORBIDDEN_FUNCTION: {
    priority: "HIGH",
    topic: "training",
    label: "Mineur nommé à une fonction interdite aux mineurs",
    place: "fonctions",
  },
  NIVOL_INVALID: {
    priority: "HIGH",
    topic: "admin",
    label: "NIVOL manquant ou invalide",
    place: "apercu",
  },
  INACTIVE_REFERENCE: {
    priority: "HIGH",
    topic: "training",
    label: "Rattachée à une entrée inactive du référentiel",
    place: "formations",
  },
  ERASURE_PENDING: {
    priority: "HIGH",
    topic: "integration",
    label: "Adresse et naissance à effacer",
    place: "arrivee",
  },
  TRAINING_EXPIRING: {
    priority: "MEDIUM",
    topic: "training",
    label: "Formation qui expire bientôt",
    place: "formations",
  },
  PREREQUISITE_MISSING: {
    priority: "MEDIUM",
    topic: "training",
    label: "Prérequis manquant",
    place: "formations",
  },
  MINOR_NO_PARENTAL_AUTH: {
    priority: "MEDIUM",
    topic: "integration",
    label: "Mineur sans autorisation parentale",
    place: "dossier",
  },
  B3_DUE: {
    priority: "MEDIUM",
    topic: "admin",
    label: "B3 à vérifier cette année",
    place: "suivi",
  },
  CORE_INCOMPLETE: {
    priority: "MEDIUM",
    topic: "training",
    label: "Tronc commun incomplet",
    place: "formations",
  },
  COMPANION_MISSING: {
    priority: "MEDIUM",
    topic: "training",
    label: "Tronc commun PSE incomplet",
    place: "formations",
  },
  COURSE_WITHOUT_BASE: {
    priority: "MEDIUM",
    topic: "training",
    label: "Formation continue sans sa formation",
    place: "formations",
  },
  COURSE_DUE: {
    priority: "MEDIUM",
    topic: "training",
    label: "Formation continue à faire",
    place: "formations",
  },
  PURGE_DUE: {
    priority: "MEDIUM",
    topic: "admin",
    label: "Fiche à purger",
    place: "apercu",
  },
  CANDIDACY_FOLLOW_UP_LATE: {
    priority: "MEDIUM",
    topic: "integration",
    label: "Relance de candidat échue",
    place: "arrivee",
  },
  FOLLOW_UP_OVERDUE: {
    priority: "MEDIUM",
    topic: "integration",
    label: "Point de suivi en retard",
    place: "suivi",
  },
  PAUSE_RETURN_PASSED: {
    priority: "MEDIUM",
    topic: "integration",
    label: "Reprise de pause dépassée",
    place: "apercu",
  },
  RESULT_PENDING: {
    priority: "LOW",
    topic: "training",
    label: "Résultat de formation à saisir",
    place: "formations",
  },
  PROFILE_INCOMPLETE: {
    priority: "LOW",
    topic: "integration",
    label: "Fiche incomplète",
    place: "dossier",
  },
  REFERENCE_NO_VALIDITY: {
    priority: "INFO",
    topic: "reference",
    label: "Formation sans durée de validité ni règle du 31/12",
    place: "apercu",
  },
} as const satisfies Record<string, AlertRuleDef>;

export type AlertCode = keyof typeof ALERT_RULES;

export const ALERT_CODES = Object.keys(ALERT_RULES) as AlertCode[];

export function isAlertCode(value: string): value is AlertCode {
  return value in ALERT_RULES;
}

export interface Alert {
  code: AlertCode;
  priority: AlertPriority;
  topic: AlertTopic;
  /** Null for an alert on the reference list. */
  personId: string | null;
  /**
   * The one training or function to act on: the missing one for a prerequisite
   * or a companion. Null when the alert is about none, or about several.
   */
  referenceId: string | null;
  /** « Prénom Nom » or the reference label. */
  subject: string;
  message: string;
  href: string;
}

/** Statuses an alert may concern (« présents »); the purge also looks at those who left. */
export const PRESENT_STATUSES: readonly PersonStatus[] = [
  "CANDIDATE",
  "ACTIVE",
  "PAUSED",
  "SUSPENDED",
];

/** Statuses whose common cores (`CORE_TRAINING_CODES`, `REQUIRED_COMPANIONS`) are asked for. */
export const CORE_STATUSES: readonly PersonStatus[] = ["ACTIVE", "PAUSED"];

export interface AlertReference {
  id: string;
  code: string;
  label: string;
  kind: "TRAINING" | "FUNCTION";
  active: boolean;
  forbiddenForMinors: boolean;
  validityMonths: number | null;
  expiresEndOfYear: boolean;
  /** Ids of the prerequisite items. */
  prerequisiteIds: readonly string[];
}

export interface AlertRecord extends RecordFact {
  referenceId: string;
  result: TrainingResult;
}

export interface AlertAppointment {
  referenceId: string;
  startDate: Date | null;
  endDate: Date | null;
}

/** Everything the rules need about one person, loaded in grouped queries (`./load.ts`). */
export interface AlertPerson {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  usageName: string | null;
  status: PersonStatus;
  nivol: string | null;
  email: string | null;
  regularMinorSupervisor: boolean;
  purgeEligibleAt: Date | null;
  pauseUntil: Date | null;
  /** Derived from the birth date (`sensitive.ts`), null when unknown. */
  age: number | null;
  /** Date of the last B3 check (never the outcome). */
  b3CheckedAt: Date | null;
  parentalAuthorization: boolean;
  /** The birth was erased (ADR-084). */
  birthErased?: boolean;
  /** What should be erased and is not; only loaded while the setting is ON. */
  overdueErasure?: OverdueErasure | null;
  /** Not cancelled. */
  records: readonly AlertRecord[];
  /** Not cancelled. */
  appointments: readonly AlertAppointment[];
  /** `followUpAt` of the open candidacy, if any. */
  candidacyFollowUpAt: Date | null;
  /** Planned (not done, not cancelled) follow-up points. */
  plannedFollowUps: readonly Date[];
}

export interface AlertConfig {
  day: Date;
  alertDays: number;
  /** `CORE_TRAINING_CODES` (CRB, GQS, TCAU, TCAS), asked of everybody. */
  coreCodes: readonly string[];
  /** `REQUIRED_COMPANIONS`: the common core of who holds a training (PSE → OPR, ECG). */
  companions: Readonly<Record<string, readonly string[]>>;
  /** `ALERT_RULES_DISABLED`. */
  disabled: ReadonlySet<AlertCode>;
  /** `SENSITIVE_ERASURE` is ON (ADR-084). */
  erasureOn?: boolean;
}

/** The rules the screens name. The one on the erasure is not named while the setting is OFF. */
export function shownAlertCodes(erasure: "OFF" | "ON"): AlertCode[] {
  return ALERT_CODES.filter((code) => erasure === "ON" || code !== "ERASURE_PENDING");
}

/**
 * Why an erasure is overdue, after « Adresse et naissance à effacer : ». Each
 * one is explained in « Arrivée ». Null: nothing is wrong (yet), nobody is alerted.
 */
const OVERDUE_REASONS: Record<OverdueErasure["reason"], string | null> = {
  OFF: null,
  NO_NIVOL: null,
  OPEN_CANDIDACY: null,
  READY: null,
  DOSSIER_IN_PROGRESS:
    "un dossier est en cours. Termine-le, ou classe-le s'il est envoyé sans aucune signature.",
  ATTESTATION: "l'attestation n'est pas rangée.",
  ATTESTATION_BIRTH:
    "le dossier signé n'a pas de date de naissance lisible, l'attestation ne peut pas être faite.",
  ATTESTATION_FILE: "le fichier de l'attestation n'a pas pu être relu.",
  UNREADABLE: "une donnée est illisible. Vérifie sa naissance et ses dossiers.",
  BIRTH_UNKNOWN:
    "sa date de naissance est inconnue, et un parent a signé ou donné son autorisation. Saisis-la.",
  LATE: "l'effacement n'a pas encore eu lieu.",
};
const UNREADABLE_DRAFT =
  "un brouillon de dossier est illisible. Ouvre-le sur place et corrige la date de naissance.";

const at = (d: Date) => d.getTime();

function activeOn(a: AlertAppointment, day: Date): boolean {
  return (
    (a.startDate === null || at(a.startDate) <= at(day)) &&
    (a.endDate === null || at(a.endDate) >= at(day))
  );
}

/**
 * One state per reference item, by id: those the person has records for, and
 * those she holds through them (`heldStates`). `references`: the whole list.
 */
export function statesOf(
  person: Pick<AlertPerson, "records">,
  day: Date,
  alertDays: number,
  references: Iterable<Pick<AlertReference, "id" | "code">>,
): Map<string, HeldState> {
  const list = [...references];
  const codeOf = new Map(list.map((r) => [r.id, r.code]));
  const lines = Map.groupBy(person.records, (r) => codeOf.get(r.referenceId) ?? "");
  const states = heldStates(lines, day, alertDays);
  return new Map(
    list.flatMap(({ id, code }) => {
      const state = states.get(code);
      return state ? [[id, state] as const] : [];
    }),
  );
}

/** Earliest date of a registration (session start or record date) to `referenceId`. */
export function registrationDate(
  person: Pick<AlertPerson, "records">,
  referenceId: string,
  day: Date,
): Date | null {
  const dates = person.records
    .filter((r) => r.referenceId === referenceId && r.result === "REGISTERED")
    .map((r) => r.sessionStart ?? r.date)
    .filter((d): d is Date => d !== null && at(d) >= at(day))
    .sort((a, b) => at(a) - at(b));
  return dates[0] ?? null;
}

/** What is wrong or missing on a record (« Fiche à corriger »), the most urgent first. */
export type RecordProblem =
  | "NIVOL_MISSING"
  | "NIVOL_INVALID"
  | "NO_PARENTAL_AUTH"
  | "NO_EMAIL"
  | "UNDATED_PASS"
  | "NO_BIRTH_DATE";

/**
 * The problems of one record, whatever the status: a candidate has no NIVOL
 * yet, and the birth date is only asked without a valid NIVOL. Mirrored in SQL
 * by `recordProblemSql` (`services/directory.ts`): change both together.
 */
export function recordProblems(
  person: Pick<
    AlertPerson,
    "status" | "nivol" | "email" | "age" | "parentalAuthorization" | "records"
  >,
): RecordProblem[] {
  const problems: RecordProblem[] = [];
  const validNivol = person.nivol !== null && NIVOL_PATTERN.test(person.nivol);
  if (!validNivol && person.status !== "CANDIDATE") {
    problems.push(person.nivol === null ? "NIVOL_MISSING" : "NIVOL_INVALID");
  }
  if (person.age !== null && person.age < MAJORITY_AGE && !person.parentalAuthorization) {
    problems.push("NO_PARENTAL_AUTH");
  }
  if (!person.email) problems.push("NO_EMAIL");
  if (person.records.some((r) => r.result === "PASSED" && r.date === null)) {
    problems.push("UNDATED_PASS");
  }
  if (person.age === null && !validNivol) problems.push("NO_BIRTH_DATE");
  return problems;
}

/**
 * Alerts of one person. `references` holds every item of the reference
 * list by id; `byCode` the same by code.
 */
export function personAlerts(
  person: AlertPerson,
  references: ReadonlyMap<string, AlertReference>,
  config: AlertConfig,
): Alert[] {
  const { day } = config;
  const out: Alert[] = [];
  const subject = `${person.firstName} ${person.usageName ?? person.lastName}`;
  const push = (
    code: AlertCode,
    message: string,
    referenceId: string | null = null,
    place?: PersonPlace,
  ) => {
    if (config.disabled.has(code)) return;
    const rule: AlertRuleDef = ALERT_RULES[code];
    out.push({
      code,
      priority: rule.priority,
      topic: rule.topic,
      personId: person.id,
      referenceId,
      subject,
      message,
      href: personHref(person.ref, place ?? rule.place),
    });
  };

  if (person.status === "LEFT") {
    if (person.purgeEligibleAt && at(person.purgeEligibleAt) <= at(day)) {
      push(
        "PURGE_DUE",
        `Conservation échue le ${formatDate(person.purgeEligibleAt)} : fiche à purger.`,
      );
    }
    return out;
  }
  if (!PRESENT_STATUSES.includes(person.status)) return out;

  const candidate = person.status === "CANDIDATE";
  const minor = person.age !== null && person.age < MAJORITY_AGE;
  const problems = new Set(recordProblems(person));
  const states = statesOf(person, day, config.alertDays, references.values());
  const byCode = new Map([...references.values()].map((r) => [r.code, r]));
  const valid = (referenceId: string | undefined) => {
    const state = referenceId ? states.get(referenceId) : undefined;
    return state !== undefined && isValidState(state.status);
  };
  const label = (referenceId: string) => {
    const reference = references.get(referenceId);
    return reference ? skillLabel(reference.code, reference.label) : "?";
  };

  // -- High --------------------------------------------------------------
  if (!candidate) {
    for (const [referenceId, state] of states) {
      // Held through another training: the alert is about that one.
      if (state.status === "EXPIRED" && state.expiresAt && !state.via) {
        push(
          "TRAINING_EXPIRED",
          `${label(referenceId)} : expirée depuis le ${formatDate(state.expiresAt)}.`,
          referenceId,
        );
      }
    }
  }
  const activeAppointments = person.appointments.filter((a) => activeOn(a, day));
  if (minor) {
    for (const a of activeAppointments) {
      if (references.get(a.referenceId)?.forbiddenForMinors) {
        push(
          "MINOR_FORBIDDEN_FUNCTION",
          `${label(a.referenceId)} : fonction interdite aux mineurs.`,
          a.referenceId,
        );
      }
    }
  }
  if (problems.has("NIVOL_MISSING") || problems.has("NIVOL_INVALID")) {
    push(
      "NIVOL_INVALID",
      person.nivol === null ? "Pas de NIVOL." : `NIVOL invalide : ${person.nivol}.`,
    );
  }
  const why = person.overdueErasure && OVERDUE_REASONS[person.overdueErasure.reason];
  if (person.overdueErasure && why) {
    const { address, birth, unreadableDraft } = person.overdueErasure;
    const what = address ? (birth ? "Adresse et naissance" : "Adresse") : "Naissance";
    push("ERASURE_PENDING", `${what} à effacer : ${unreadableDraft ? UNREADABLE_DRAFT : why}`);
  }
  const inactiveLinks = new Set<string>();
  for (const a of activeAppointments) {
    if (references.get(a.referenceId)?.active === false) inactiveLinks.add(a.referenceId);
  }
  for (const r of person.records) {
    const when = r.sessionStart ?? r.date;
    if (
      r.result === "REGISTERED" &&
      (when === null || at(when) >= at(day)) &&
      references.get(r.referenceId)?.active === false
    ) {
      inactiveLinks.add(r.referenceId);
    }
  }
  for (const referenceId of inactiveLinks) {
    push(
      "INACTIVE_REFERENCE",
      `${label(referenceId)} : inscription ou nomination sur une entrée inactive du référentiel.`,
      referenceId,
    );
  }

  // -- Medium ------------------------------------------------------------
  if (!candidate) {
    for (const [referenceId, state] of states) {
      if (state.status === "EXPIRING" && state.expiresAt && !state.via) {
        push(
          "TRAINING_EXPIRING",
          `${label(referenceId)} : expire le ${formatDate(state.expiresAt)}.`,
          referenceId,
        );
      }
    }
    for (const [referenceId, state] of states) {
      if (!isValidState(state.status) || state.via) continue;
      for (const prerequisiteId of references.get(referenceId)?.prerequisiteIds ?? []) {
        if (!valid(prerequisiteId)) {
          push(
            "PREREQUISITE_MISSING",
            `${label(referenceId)} valide sans ${label(prerequisiteId)} à jour.`,
            prerequisiteId,
          );
        }
      }
    }
  }
  if (problems.has("NO_PARENTAL_AUTH")) {
    push("MINOR_NO_PARENTAL_AUTH", "Mineur sans autorisation parentale enregistrée.");
  }
  if (
    person.regularMinorSupervisor &&
    (person.status === "ACTIVE" || person.status === "PAUSED") &&
    b3Due(person.b3CheckedAt, day)
  ) {
    push(
      "B3_DUE",
      person.b3CheckedAt
        ? `Dernière vérification le ${formatDate(person.b3CheckedAt)}.`
        : "Jamais vérifié.",
    );
  }
  if (!candidate) {
    // Instead of a deadline, once for all the courses of one training: it is what is to check.
    const done = [...states].flatMap(([id, state]) => {
      const code = references.get(id)?.code ?? "";
      const kept = KEEPS_ALIVE[code];
      return kept && state.status === "WITHOUT_BASE" ? [{ code, base: kept.base }] : [];
    });
    for (const [base, courses] of Map.groupBy(done, (c) => c.base)) {
      const item = byCode.get(base);
      push(
        "COURSE_WITHOUT_BASE",
        `${courses.map((c) => c.code).join(" et ")} sans ${item ? label(item.id) : base} : ajoute cette formation, ou corrige la ligne.`,
        item?.id ?? null,
      );
    }
  }
  if (CORE_STATUSES.includes(person.status)) {
    // One line, never late: an old course that is over is not told as well.
    for (const { code, base } of ASKED_COURSES) {
      const course = byCode.get(code);
      const kept = byCode.get(base);
      if (course?.active && states.get(course.id)?.status === "DUE")
        push(
          "COURSE_DUE",
          `${label(course.id)} à faire : ${kept ? label(kept.id) : base} se recycle chaque année.`,
          course.id,
        );
    }
    const missing = (codes: readonly string[]) => codes.filter((c) => !valid(byCode.get(c)?.id));
    const named = (codes: readonly string[]) => {
      const names = codes.map((code) => {
        const ref = byCode.get(code);
        const registered = ref ? registrationDate(person, ref.id, day) : null;
        return registered ? `${code} (inscrit(e) le ${formatDate(registered)})` : code;
      });
      return `${names.join(", ")}.`;
    };
    const core = missing(config.coreCodes);
    if (core.length > 0) push("CORE_INCOMPLETE", `Manque : ${named(core)}`);
    for (const [code, required] of Object.entries(config.companions)) {
      if (!valid(byCode.get(code)?.id)) continue;
      const lacking = missing(required);
      if (lacking.length === 0) continue;
      const only = lacking.length === 1 ? byCode.get(lacking[0] ?? "")?.id : undefined;
      // The label of the rule says « PSE ».
      const about = code === "PSE" ? "Manque" : `${code}, manque`;
      push("COMPANION_MISSING", `${about} : ${named(lacking)}`, only ?? null);
    }
  }
  if (person.candidacyFollowUpAt && at(person.candidacyFollowUpAt) < at(day)) {
    push(
      "CANDIDACY_FOLLOW_UP_LATE",
      `Relance prévue le ${formatDate(person.candidacyFollowUpAt)}.`,
    );
  }
  if (person.status === "ACTIVE" || person.status === "PAUSED") {
    const late = person.plannedFollowUps
      .filter((d) => at(d) < at(day))
      .sort((a, b) => at(a) - at(b));
    if (late[0]) push("FOLLOW_UP_OVERDUE", `Point prévu le ${formatDate(late[0])}.`);
  }
  if (person.status === "PAUSED" && person.pauseUntil && at(person.pauseUntil) < at(day)) {
    push("PAUSE_RETURN_PASSED", `Reprise prévue le ${formatDate(person.pauseUntil)}.`);
  }

  // -- Low ---------------------------------------------------------------
  for (const [referenceId, state] of states) {
    if (state.pendingResult)
      push(
        "RESULT_PENDING",
        `${label(referenceId)} : date passée, résultat à saisir.`,
        referenceId,
      );
  }
  const lacking: string[] = [];
  if (problems.has("NO_EMAIL")) lacking.push("e-mail");
  // Asked here even with a NIVOL, unless it was erased or will be (ADR-084).
  const hasNivol = person.nivol !== null && NIVOL_PATTERN.test(person.nivol);
  const noBirthDate =
    person.age === null &&
    !(hasNivol && (config.erasureOn === true || person.birthErased === true));
  if (noBirthDate) lacking.push("date de naissance");
  if (problems.has("UNDATED_PASS")) lacking.push("dates d'obtention");
  if (lacking.length > 0) {
    // The dates of the trainings are corrected with them, the rest in « Dossier ».
    const place = person.email && !noBirthDate ? "formations" : "dossier";
    push("PROFILE_INCOMPLETE", `Manque : ${lacking.join(", ")}.`, null, place);
  }

  return out;
}

/** INFO alerts on the reference list itself. */
export function referenceAlerts(
  references: Iterable<AlertReference>,
  config: Pick<AlertConfig, "disabled">,
): Alert[] {
  if (config.disabled.has("REFERENCE_NO_VALIDITY")) return [];
  const rule = ALERT_RULES.REFERENCE_NO_VALIDITY;
  return [...references]
    .filter(
      (r) => r.active && r.kind === "TRAINING" && r.validityMonths === null && !r.expiresEndOfYear,
    )
    .map((r) => ({
      code: "REFERENCE_NO_VALIDITY" as const,
      priority: rule.priority,
      topic: rule.topic,
      personId: null,
      referenceId: r.id,
      subject: `${r.code} : ${r.label}`,
      message: "Ni durée de validité ni règle du 31/12 : l'échéance n'est jamais calculée.",
      href: "/formations/referentiel",
    }));
}

/** Sort: priority first, then subject. */
export function sortAlerts(alerts: Alert[]): Alert[] {
  const rank = (p: AlertPriority) => ALERT_PRIORITIES.indexOf(p);
  return alerts.sort(
    (a, b) =>
      rank(a.priority) - rank(b.priority) ||
      a.subject.localeCompare(b.subject, "fr") ||
      a.code.localeCompare(b.code),
  );
}
