/**
 * Addresses of « Aujourd'hui »: the only place that builds them. The former
 * ones are in `oldAddresses.ts`. Client-safe.
 */

import type { TodoGroup } from "./todos";

/** Search parameters as a page receives them. */
export type Query = Record<string, string | string[] | undefined>;

/** Filters of « À corriger »; the codes are checked by `parseAlertFilters`. */
export interface CorrectionFilters {
  scope: "mine" | "all";
  priority: string | null;
  code: string | null;
  ownCandidates: boolean;
  personRef: string | null;
}

/** The first value of each named parameter; empty and unknown ones are dropped. */
export function pick(query: Query, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    names.flatMap((name) => {
      const [value] = [query[name]].flat();
      return value ? [[name, value]] : [];
    }),
  );
}

/** A path with its parameters. */
export function address(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

/** Ma liste, with the panel of a task open. */
export const todoHref = (todoId: string) => address("/", { tache: todoId });

/** Ma liste, with « Ajouter » open for a person. */
export const addTodoHref = (personRef: string) => address("/", { personne: personRef });

/** What the cards of Ma liste show alone. */
export type ListView = Extract<TodoGroup, "overdue" | "today" | "week"> | "corrections";

const VIEWS: readonly [ListView, string][] = [
  ["overdue", "retard"],
  ["today", "aujourdhui"],
  ["week", "semaine"],
  ["corrections", "corriger"],
];

/** The card chosen in the address (`?voir=`); null for the whole list. */
export function listView(query: Query): ListView | null {
  const { voir } = pick(query, ["voir"]);
  return VIEWS.find(([, value]) => value === voir)?.[0] ?? null;
}

/** Ma liste, or one of its cards; `all`: every line of the long groups. */
export function listHref(view: ListView | null, { all = false }: { all?: boolean } = {}): string {
  const voir = VIEWS.find(([name]) => name === view)?.[1];
  return address("/", { ...(voir && { voir }), ...(all && { tout: "1" }) });
}

/** A project: `membre` filters its tasks, `tache` opens one. */
export function projectHref(id: string, query: Query = {}): string {
  return address(`/projets/${encodeURIComponent(id)}`, pick(query, ["membre", "tache"]));
}

/**
 * « À corriger » with its filters. `pour` is written whenever leaving it out
 * would change the scope: a rule or a person alone means « Toutes ».
 */
export function correctionsHref(filters: CorrectionFilters): string {
  const { scope, priority, code, ownCandidates, personRef } = filters;
  return address("/", {
    voir: "corriger",
    ...(scope === "all" ? { pour: "tous" } : (code ?? personRef) ? { pour: "moi" } : {}),
    ...(priority && { priorite: priority }),
    ...(code && { regle: code }),
    ...(ownCandidates && { responsable: "moi" }),
    ...(personRef && { fiche: personRef }),
  });
}

const ALERT_FILTERS = ["pour", "priorite", "regle", "responsable"] as const;

/** The filters of « À corriger » as `parseAlertFilters` reads them (`fiche` is its `personne`). */
export function correctionsQuery(query: Query): Record<string, string> {
  const { fiche, ...filters } = pick(query, [...ALERT_FILTERS, "fiche"]);
  return { ...filters, ...(fiche && { personne: fiche }) };
}
