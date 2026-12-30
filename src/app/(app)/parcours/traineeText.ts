import { formatDayInWords } from "@/lib/dates";
import { skillLabel } from "@/lib/skillLabel";
import { missingNames, postToFind, type ModuleStep, type TraineeSteps } from "@/server/trainees";
import type { TraineeFilter } from "@/server/services/trainees";

/**
 * Words of the trainees (`/parcours/stagiaires`): their list and their page.
 * Pure and client-safe. What is done, missing or next comes from
 * `traineeSteps`; nothing is decided here.
 */

export const moduleName = ({ code, label }: { code: string; label: string }) =>
  skillLabel(code, label);

const done = (on: Date | null, day: Date) => (on ? `Fait le ${formatDayInWords(on, day)}` : "Fait");
const planned = (on: Date | null, day: Date) =>
  on ? `Prévu le ${formatDayInWords(on, day)}` : "Prévu";
const isPast = (on: Date | null, day: Date) => on !== null && on.getTime() < day.getTime();
/** « CRB et GQS », « CRB, GQS et TCAS ». */
const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} et ${names.at(-1) ?? ""}`;

// ---------------------------------------------------------------------------
// Page of a trainee
// ---------------------------------------------------------------------------

export function moduleText({ state, on, awaitsResult }: ModuleStep, day: Date): string {
  switch (state) {
    case "DONE":
      return done(on, day);
    case "PLANNED":
      return `${planned(on, day)}${awaitsResult ? ", résultat attendu" : ""}`;
    case "TO_CONFIRM":
      return "Diplôme à confirmer";
    case "MISSING":
      return "À faire";
  }
}

export function gearText({ state, on }: TraineeSteps["gear"], day: Date): string {
  if (state === "DONE") return done(on, day);
  if (state === "MISSING") return "À faire";
  return `${planned(on, day)}${isPast(on, day) ? ", à valider" : ""}`;
}

export function postText({ post, gear }: TraineeSteps, day: Date): string {
  if (post.state === "DONE") return done(post.on, day);
  if (post.state === "PLANNED") return planned(post.on, day);
  if (post.awaitsPresence) return "Présence à confirmer";
  return gear.state === "DONE" ? "À faire" : "Après la découverte du matériel";
}

export function pseText({ pse, ready, missing }: TraineeSteps, day: Date): string {
  if (pse.state === "DONE") return done(pse.on, day);
  if (pse.state === "REGISTERED" && pse.on) {
    const on = formatDayInWords(pse.on, day);
    return pse.awaitsResult
      ? `PSE du ${on}, résultat à saisir.`
      : `Inscription prise pour le ${on}.`;
  }
  return ready
    ? "Les deux parcours sont en ordre."
    : `Encore à régler : ${missingNames(missing).join(", ")}.`;
}

/** Registered for the PSE while a step is missing (again); null otherwise. */
export function pseToCheck({ pse, missing }: TraineeSteps): string | null {
  if (pse.state !== "REGISTERED" || missing.length === 0) return null;
  return `Inscription au PSE à vérifier. Il manque : ${missingNames(missing).join(", ")}.`;
}

// ---------------------------------------------------------------------------
// Row of the list
// ---------------------------------------------------------------------------

/** « Tronc commun »: what has no date, otherwise the dates to come. */
export function modulesText({ modules }: TraineeSteps, day: Date): string {
  const named = (state: ModuleStep["state"]) =>
    list(modules.filter((m) => m.state === state).map(moduleName));
  const toPlan = named("MISSING");
  const toConfirm = named("TO_CONFIRM");
  if (toPlan || toConfirm)
    return [toPlan && `${toPlan} à programmer`, toConfirm && `${toConfirm} à confirmer`]
      .filter(Boolean)
      .join(", ");
  const dated = modules.flatMap((m) =>
    m.state === "PLANNED" && m.on
      ? [{ name: moduleName(m), on: m.on, awaited: m.awaitsResult }]
      : [],
  );
  if (dated.length === 0) return "Terminé";
  const waiting = list(dated.filter((m) => m.awaited).map((m) => m.name));
  const coming = Map.groupBy(
    dated.filter((m) => !m.awaited).sort((a, b) => a.on.getTime() - b.on.getTime()),
    (m) => formatDayInWords(m.on, day),
  );
  return [
    ...(waiting ? [`Résultat attendu pour ${waiting}`] : []),
    ...[...coming].map(([on, group]) => `${list(group.map((m) => m.name))} le ${on}`),
  ].join(", ");
}

/** « Terrain »: the gear, then the post. */
export function fieldText({ gear, post }: TraineeSteps, day: Date): string {
  if (gear.state === "MISSING") return "Matériel à découvrir";
  if (gear.state === "PLANNED" && gear.on)
    return isPast(gear.on, day)
      ? "Matériel à valider"
      : `Matériel le ${formatDayInWords(gear.on, day)}`;
  if (post.state === "PLANNED" && post.on)
    return `Sur un poste le ${formatDayInWords(post.on, day)}`;
  if (post.awaitsPresence) return "Présence à confirmer";
  return post.state === "DONE" ? "Terminé" : "Poste à trouver";
}

/** `tone`: colour of its chip; null: plain text. */
export function pseChip(
  steps: TraineeSteps,
  day: Date,
): { text: string; tone: "ok" | "warn" | "danger" | null } {
  const { pse, ready, missing } = steps;
  if (pse.awaitsResult) return { text: "Résultat à saisir", tone: "danger" };
  if (pse.state === "REGISTERED" && pse.on) {
    const text = `Le ${formatDayInWords(pse.on, day)}`;
    return pseToCheck(steps)
      ? { text: `${text}, à vérifier`, tone: "danger" }
      : { text, tone: "ok" };
  }
  if (ready) return { text: "Peut s'inscrire", tone: "warn" };
  return missing.length === 1 && missing[0]?.kind === "ARRIVAL"
    ? { text: "Après son arrivée", tone: null }
    : { text: "Après les deux parcours", tone: null };
}

export type RowAction =
  | { kind: "MODULE"; label: string; module: ModuleStep }
  | { kind: "GEAR" | "POST" | "PSE_RESULT" | "ARRIVAL" | "PSE" | "VIEW"; label: string };

const LABELS = {
  GEAR: "Fixer",
  POST: "Placer",
  PSE_RESULT: "Saisir",
  ARRIVAL: "Finir l'arrivée",
  PSE: "Inscrire au PSE",
  VIEW: "Voir",
} as const;

/** The one button of a row: her next step, or the step of the card opened. */
export function nextAction(steps: TraineeSteps, filter?: TraineeFilter): RowAction {
  const { gear, modules } = steps;
  let next = steps.next;
  if (filter === "GEAR" && gear.state === "MISSING") next = "GEAR";
  if (filter === "POST" && postToFind(steps)) next = "POST";
  if (next !== "MODULE") return { kind: next, label: LABELS[next] };
  const missing = modules.find((m) => m.state === "MISSING");
  return missing
    ? { kind: "MODULE", label: "Inscrire", module: missing }
    : { kind: "VIEW", label: LABELS.VIEW };
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

export const commentsText = (n: number) =>
  n === 0 ? "Commenter" : `${String(n)} commentaire${n > 1 ? "s" : ""}`;

export function withdrawnText(n: number): string {
  const s = n > 1 ? "s" : "";
  return `${String(n)} stagiaire${s} suspendu${s} ou inactif${s}`;
}
