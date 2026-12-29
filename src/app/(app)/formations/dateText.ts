import { formatDate } from "@/lib/dates";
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

/**
 * A failure, an absence or a cancelled date of this day sends the person back
 * to « À inscrire ». Older, only a request or an expired training does
 * (`trainingNeeds`): the screens must not promise it.
 */
export const comesBack = (day: Date, today: Date) =>
  day.getTime() > addMonthsUtc(today, -RETRY_MONTHS).getTime();
