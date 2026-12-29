import { expect, it } from "vitest";
import { personHref, type PersonPlace } from "@/lib/personTabs";
import { presentTab } from "../presentTab";

const opened = (place: PersonPlace) => {
  const query = new URL(personHref("P-00001", place), "http://localhost").searchParams;
  return presentTab(query.get("onglet") ?? undefined, query.get("voir") ?? undefined);
};

it.each([
  ["apercu", "apercu"],
  ["formations", "formations"],
  // The functions are shown under the trainings: the server never sees the « # ».
  ["fonctions", "formations"],
  ["activite", "suivi"],
  ["suivi", "suivi"],
  ["dossier", "documents"],
  ["documents", "documents"],
  ["arrivee", "integration"],
  ["historique", "historique"],
] as const)("the new address of %s opens the present tab %s", (place, tab) => {
  expect(opened(place)).toBe(tab);
});

it("leaves the old keys, an unknown key and no key as they are", () => {
  for (const key of ["integration", "fonctions", "suivi", "documents", "historique", "inconnu"]) {
    expect(presentTab(key, undefined)).toBe(key);
  }
  expect(presentTab(undefined, undefined)).toBeUndefined();
  expect(presentTab(["suivi", "apercu"], undefined)).toBeUndefined();
});
