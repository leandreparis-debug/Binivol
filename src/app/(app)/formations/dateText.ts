import type { TrainingResult } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/dates";
import { TRAINING_RESULT_LABELS } from "@/lib/labels";
import { addMonthsUtc } from "@/server/reference";
import { RETRY_MONTHS } from "@/server/trainingNeeds";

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
