/**
 * Addresses of a person page: the only place that builds them. Client-safe.
 * `voir` opens a folded block; the « # » scrolls to it.
 */

export type PersonTab = "apercu" | "formations" | "activite" | "dossier";

/** A tab, or a block inside a tab. */
export type PersonPlace =
  | PersonTab
  | "b3"
  | "fonctions"
  | "missions"
  | "suivi"
  | "documents"
  | "journal"
  | "journalEntier"
  | "arrivee"
  | "historique";

/** Id of the field of the journal: « Écrire dans le journal » leads to it. */
export const JOURNAL_FIELD_ID = "commentaire";

/** Id of the box « B3 vu » of « Aperçu »: « Toutes les actions » leads to it. */
export const B3_BOX_ID = "b3-vu";

const PLACES: Record<PersonPlace, string> = {
  apercu: "?onglet=apercu",
  formations: "?onglet=formations",
  activite: "?onglet=activite",
  dossier: "?onglet=dossier",
  b3: `?onglet=apercu#${B3_BOX_ID}`,
  fonctions: "?onglet=formations#fonctions",
  missions: "?onglet=activite&missions=50#missions",
  suivi: "?onglet=activite#suivi",
  documents: "?onglet=dossier#documents",
  journal: `?onglet=dossier#${JOURNAL_FIELD_ID}`,
  journalEntier: "?onglet=dossier&journal=tout",
  arrivee: "?onglet=dossier&voir=arrivee#arrivee",
  historique: "?onglet=dossier&voir=historique#historique",
};

/** Blocks of « Dossier » that `voir` opens. */
const FOLDED: readonly PersonPlace[] = ["arrivee", "historique"];

/** Keys of the seven former tabs that no longer exist (stored notifications, e-mails, bookmarks). */
const OLD_TABS = new Map<string, PersonPlace>([
  ["integration", "arrivee"],
  ["fonctions", "fonctions"],
  ["suivi", "suivi"],
  ["documents", "documents"],
  ["historique", "historique"],
]);

/**
 * Address of the page of a person, on a place of it. Without a place, the page
 * chooses its tab (« Aperçu », or the arrival of a candidate).
 *
 * `keep`: what « Dossier » already shows and must not lose, its open block and
 * the whole journal.
 *
 * @example personHref("P-00001", "suivi") // "/benevoles/P-00001?onglet=activite#suivi"
 */
export function personHref(
  ref: string,
  place?: PersonPlace,
  keep: { voir?: string | undefined; wholeJournal?: boolean } = {},
): string {
  const [query = "", anchor] = (place ? PLACES[place] : "").split("#");
  let kept = query;
  if (FOLDED.some((block) => block === keep.voir) && !query.includes("&voir="))
    kept += `&voir=${String(keep.voir)}`;
  if (keep.wholeJournal && !query.includes("&journal=")) kept += "&journal=tout";
  return `/benevoles/${ref}${kept}${anchor ? `#${anchor}` : ""}`;
}

/** Where a former `?onglet=` key leads now; null for a present key or an unknown one. */
export function oldTabPlace(key: string): PersonPlace | null {
  return OLD_TABS.get(key) ?? null;
}
