type Param = string | string[] | undefined;

/**
 * Temporary: the page still has its seven tabs while the links already carry
 * the new addresses (`personHref`). Gives the present tab of a new address;
 * any other key is returned as it is. Goes away with the page in four tabs.
 */
export function presentTab(onglet: Param, voir: Param): string | undefined {
  if (typeof onglet !== "string") return undefined;
  if (onglet === "activite") return "suivi";
  if (onglet !== "dossier") return onglet;
  if (voir === "arrivee") return "integration";
  return voir === "historique" ? "historique" : "documents";
}
