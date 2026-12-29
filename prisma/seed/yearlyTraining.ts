/**
 * Day of a training valid until 31 December (FCPSE), done this year by the person `index`: a day
 * of February, or `today` while that day is still to come. The one of last year would no longer do:
 * from 1 January it is expired, and nobody would hold a valid one.
 */
export function doneThisYear(today: Date, index: number): Date {
  const usual = new Date(Date.UTC(today.getUTCFullYear(), 1, 1 + (index % 25)));
  return usual <= today ? usual : today;
}
