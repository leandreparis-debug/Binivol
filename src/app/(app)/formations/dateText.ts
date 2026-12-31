import type { TrainingResult } from "@/generated/prisma/enums";
import { formatDate, formatDayInWords } from "@/lib/dates";
import { TRAINING_RESULT_LABELS } from "@/lib/labels";
import { addMonthsUtc } from "@/server/reference";
import { missingNames, type PseBlock } from "@/server/trainees";
import { RETRY_MONTHS, type NeedReason } from "@/server/trainingNeeds";

/** Words and rules shared by the screens that show training dates. Client-safe. */

/** A calendar day as `AAAA-MM-JJ`, for the forms. */
export const isoDay = (day: Date) => day.toISOString().slice(0, 10);

/** « 12/01/2027 », or « Du 12/01/2027 au 13/01/2027 ». */
export function periodText(date: { startDate: Date; endDate: Date | null }): string {
  const { startDate, endDate } = date;
  return endDate && endDate.getTime() !== startDate.getTime()
    ? `Du ${formatDate(startDate)} au ${formatDate(endDate)}`
    : formatDate(startDate);
}

const weekdayAndDay = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
});

/** « Samedi 12 décembre », or « Du samedi 12 au dimanche 13 décembre »; the year when it is another one. */
export function periodInWords(
  { startDate, endDate }: { startDate: Date; endDate: Date | null },
  today: Date,
): string {
  const words = (day: Date) => formatDayInWords(day, today, { weekday: true });
  const last = endDate ?? startDate;
  const [from, to] = [isoDay(startDate), isoDay(last)];
  if (from === to) return `${words(last).charAt(0).toUpperCase()}${words(last).slice(1)}`;
  // What both days share is said once, at the end.
  const start =
    from.slice(0, 7) === to.slice(0, 7)
      ? weekdayAndDay.format(startDate).replace(/ 1$/, " 1er")
      : formatDayInWords(startDate, from.slice(0, 4) === to.slice(0, 4) ? startDate : today, {
          weekday: true,
        });
  return `Du ${start} au ${words(last)}`;
}

export const peopleText = (n: number) => `${n} personne${n > 1 ? "s" : ""}`;

export const registeredText = (n: number) => `${n} inscrit${n > 1 ? "s" : ""}`;

/** Registered, or to confirm: the result is still to be entered. */
export const isPending = (result: TrainingResult) =>
  result === "REGISTERED" || result === "TO_CONFIRM";

/** The day a training ends: the one proposed as its obtention date. */
export const lastDayOf = (date: { startDate: Date; endDate: Date | null }) =>
  date.endDate ?? date.startDate;

/** What is known of the result: « Résultat à saisir » once the training is over. */
export const resultText = (result: TrainingResult, over: boolean) =>
  result === "REGISTERED" && over ? "Résultat à saisir" : TRAINING_RESULT_LABELS[result];

/**
 * Of a day typed on screen, which the server did not see yet: recent enough
 * for a failure or an absence to send the person back to « À inscrire ».
 */
export const isRecent = (day: Date, today: Date) =>
  day.getTime() > addMonthsUtc(today, -RETRY_MONTHS).getTime();

/** The dates to come of one training, as `RegisterForm` proposes them. */
export const knownDates = (
  upcoming: readonly {
    sessionId: string | null;
    referenceId: string;
    startDate: Date;
    place: string | null;
  }[],
  referenceId: string,
  today: Date,
) =>
  upcoming
    .filter((d) => d.referenceId === referenceId)
    .map((d) => ({
      sessionId: d.sessionId,
      day: isoDay(d.startDate),
      label: [formatDate(d.startDate), d.place].filter(Boolean).join(", "),
      started: d.startDate < today,
    }));

/** In place of « Inscrire »: why somebody cannot be registered for the PSE yet. */
export function pseMissingText(missing: PseBlock["missing"]): string {
  const has = (...kinds: PseBlock["missing"][number]["kind"][]) =>
    missing.some((m) => kinds.includes(m.kind));
  if (has("ARRIVAL")) return "Arrivée à finir.";
  const names = `Il manque : ${missingNames(missing).join(", ")}.`;
  if (has("NIVOL")) return names;
  return `${has("GEAR", "POST") ? "Terrain" : "Tronc commun"} à finir. ${names}`;
}

/** The people offered by a form, with what each one misses before the PSE. */
export function withPseMissing<P extends { id: string }>(
  people: readonly P[],
  blocks: readonly PseBlock[],
): (P & { pseMissing?: PseBlock["missing"] })[] {
  const missing = new Map(blocks.map((b) => [b.personId, b.missing]));
  return people.map((p) => {
    const pseMissing = missing.get(p.id);
    return pseMissing ? { ...p, pseMissing } : p;
  });
}

/** Why somebody is in « À inscrire », in plain words. */
export function needReasonText(reason: NeedReason): string {
  if (reason.kind === "NO_DATE") return "Inscription sans date";
  if (reason.kind === "CORE_MODULE") return "Module du tronc commun";
  if (reason.kind === "COMPANION") return `Tronc commun ${reason.of}`;
  if (reason.kind === "YEARLY") return "À faire chaque année";
  if (reason.kind === "PSE_READY") return "Parcours terminé";
  if (reason.at === null && reason.kind === "FAILED") return "Pas obtenue, date inconnue";
  if (reason.at === null && reason.kind === "ABSENT") return "Absence, date inconnue";
  const day = formatDate(reason.at);
  switch (reason.kind) {
    case "WISH": {
      const priority = reason.priority > 0 ? `, priorité ${String(reason.priority)}` : "";
      const comment = reason.comment ? ` : ${reason.comment}` : "";
      const valid = reason.stillValid ? ", formation encore valide" : "";
      return `Demande du ${day}${valid}${priority}${comment}`;
    }
    case "FAILED":
      return `Pas obtenue le ${day}`;
    case "ABSENT":
      return `Absence le ${day}`;
    case "DATE_CANCELLED":
      return `Date du ${day} annulée`;
    case "EXPIRED":
      return `Expirée, valable jusqu'au ${day}`;
    case "EXPIRING":
      return `Expire le ${day}`;
  }
}
