import { address, pick, type Query } from "./todayAddresses";
import { isoDay } from "./todos";

/**
 * Addresses of « Inscriptions » (`/formations`): the only place that builds
 * them. Client-safe. Unknown values are ignored.
 */

/** What a counter shows alone. */
export type DatesView = "toEnter" | "upcoming";

const VIEWS: readonly [DatesView, string][] = [
  ["toEnter", "resultats"],
  ["upcoming", "a-venir"],
];

export interface DatesQuery {
  view: DatesView | null;
  /** `dateKey` of the chosen date. */
  date: string | null;
  /** « Inscriptions récentes » on top (« Tout voir » of the figures). */
  recent: boolean;
}

/** Name of a date in the address: its own, or its training and day while it has no page. */
export const dateKey = (date: { sessionId: string | null; referenceId: string; startDate: Date }) =>
  date.sessionId ?? `${date.referenceId}_${isoDay(date.startDate)}`;

export function parseDatesQuery(query: Query): DatesQuery {
  const { voir, date, inscriptions } = pick(query, ["voir", "date", "inscriptions"]);
  return {
    view: VIEWS.find(([, value]) => value === voir)?.[0] ?? null,
    date: date && /^[\w-]{1,60}$/.test(date) ? date : null,
    recent: inscriptions === "recentes",
  };
}

export function formationsHref({ view, date, recent }: Partial<DatesQuery> = {}): string {
  const voir = VIEWS.find(([name]) => name === view)?.[1];
  return address("/formations", {
    ...(recent && { inscriptions: "recentes" }),
    ...(voir && { voir }),
    ...(date && { date }),
  });
}
