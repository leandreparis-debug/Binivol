import { describe, expect, it } from "vitest";
import { oldTabPlace, personHref } from "../personTabs";

describe("addresses of a person page", () => {
  it("opens the default tab without a place", () => {
    expect(personHref("P-00001")).toBe("/benevoles/P-00001");
  });

  it.each([
    ["apercu", "?onglet=apercu"],
    ["formations", "?onglet=formations"],
    ["activite", "?onglet=activite"],
    ["dossier", "?onglet=dossier"],
    ["fonctions", "?onglet=formations#fonctions"],
    ["missions", "?onglet=activite&missions=50#missions"],
    ["suivi", "?onglet=activite#suivi"],
    ["documents", "?onglet=dossier#documents"],
    ["journal", "?onglet=dossier#commentaire"],
    ["journalEntier", "?onglet=dossier&journal=tout"],
    ["arrivee", "?onglet=dossier&voir=arrivee#arrivee"],
    ["historique", "?onglet=dossier&voir=historique#historique"],
  ] as const)("%s", (place, end) => {
    expect(personHref("P-00001", place)).toBe(`/benevoles/P-00001${end}`);
  });

  it.each([
    ["integration", "arrivee"],
    ["fonctions", "fonctions"],
    ["suivi", "suivi"],
    ["documents", "documents"],
    ["historique", "historique"],
  ])("the old key %s goes to %s", (key, place) => {
    expect(oldTabPlace(key)).toBe(place);
  });

  it.each(["apercu", "formations", "activite", "dossier", "inconnu", "", "toString"])(
    "%j is not an old key: nothing to redirect",
    (key) => {
      expect(oldTabPlace(key)).toBeNull();
    },
  );
});
