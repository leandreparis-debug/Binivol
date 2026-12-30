/**
 * Focus in the list of dates, whose rows go away once done. A row is a link
 * with `data-date-key`. Client-only.
 */

/** Title of the list: takes the focus when no row can. */
export const DATES_TITLE = "liste-dates";

/** A row, and the order of the list when it was last there. */
export interface Place {
  key: string;
  order: readonly string[];
}

/** The rows on screen: those of a folded block cannot take the focus. */
const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-date-key]")].filter(
    (row) => !row.closest("details:not([open])"),
  );
export const dateKeys = () => rows().map((row) => row.dataset.dateKey ?? "");

/** The row of this place, else the next one still there, else the title of the list. */
export function focusDate({ key, order }: Place) {
  const shown = new Map(rows().map((row) => [row.dataset.dateKey ?? "", row]));
  const at = order.indexOf(key);
  const next = at < 0 ? undefined : order.slice(at + 1).find((k) => shown.has(k));
  const target = shown.get(key) ?? (next ? shown.get(next) : undefined);
  (target ?? document.getElementById(DATES_TITLE))?.focus();
}
