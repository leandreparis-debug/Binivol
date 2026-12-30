import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousViolation } from "./dossierFlow";
import { expectNoHorizontalScroll, loginAs } from "./helpers";

/*
 * Erasure of the address and birth once the NIVOL is added (ADR-084), the setting
 * ON. It changes every arrival: this project runs alone, after all the others, and
 * puts the setting back to OFF.
 */

test.describe.configure({ mode: "serial" });

const setup = (arg: "ON" | "OFF" | "people") =>
  execFileSync("node_modules/.bin/tsx", ["e2e/erasureSetup.ts", arg], { encoding: "utf8" });
let refs: { adult: string; minor: string };

test.beforeAll(() => {
  refs = JSON.parse(setup("people")) as typeof refs;
  setup("ON");
});
test.afterAll(() => {
  setup("OFF");
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openArrival(page: Page, ref: string) {
  await loginAs(page, "diamant");
  await page.goto(`/benevoles/${ref}?onglet=dossier&voir=arrivee`);
}

/** Types the NIVOL, reads what will go, and accepts it. */
async function addNivol(page: Page, nivol: string, announced: RegExp) {
  await button(page, "Finaliser l'intégration").click();
  await page.getByRole("dialog").getByLabel("NIVOL").fill(nivol);
  await button(page, "Continuer").click();
  const check = page.getByRole("dialog", { name: "Vérifie le NIVOL" });
  await expect(check).toContainText(announced);
  await expectNoSeriousViolation(page);
  await button(page, "Ajouter et effacer").click();
  await expect(page.getByRole("status").filter({ hasText: /Intégration finalisée/ })).toBeVisible();
}

test("an adult: erased, then undone, typed again and erased again", async ({ page }) => {
  await openArrival(page, refs.adult);
  await addNivol(page, "00055500001A", /l'adresse et la naissance seront effacées/);
  await expect(page.getByTestId("erasure-note")).toContainText("Adresse et naissance effacées le");
  await button(page, "Afficher les données sensibles").click();
  await expect(page.getByText(/^Effacée le/).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Naissanceville");

  await button(page, "Annuler la clôture").click();
  const undo = page.getByRole("dialog");
  await expect(undo).toContainText("Tu devras les ressaisir avant de recommencer.");
  await undo.getByLabel("Motif").fill("NIVOL donné par erreur (essai)");
  await undo.getByRole("button", { name: /Annuler la clôture|Confirmer/ }).click();
  await expect(undo).toBeHidden();
  await expect(page.getByText(/Intégration finalisée :/)).toHaveCount(0);

  await button(page, "Ressaisir l'adresse et la naissance").click();
  for (const [field, value] of Object.entries({
    birthDate: "1990-05-04",
    birthCity: "Naissanceville",
    birthDepartment: "78",
    street: "14 allée des Essais",
    postalCode: "78000",
    city: "Villefictive",
  }))
    await page.locator(`#re-${field}`).fill(value);
  await button(page, "Enregistrer").click();
  await expect(page.getByText("Adresse et naissance enregistrées.")).toBeVisible();
  await addNivol(page, "00055500002B", /l'adresse et la naissance seront effacées/);
  await expect(page.getByTestId("erasure-note")).toContainText("Adresse et naissance effacées le");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a minor: the address goes, the birth stays until she is 18", async ({ page }) => {
    await openArrival(page, refs.minor);
    await addNivol(page, "00055500003C", /l'adresse sera effacée[\s\S]*jusqu'à ses 18 ans/);
    await expect(page.locator("main")).toContainText("Naissance gardée jusqu'à ses 18 ans");
    await expect(page.locator("body")).toContainText("Mineur");
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  });
});
