import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, isMobileProject, loginAs, sectionNav } from "./helpers";

/*
 * Lot 7: the tabs of « Bénévoles » and the ways between them, on desktop and
 * at 390 px. Reads only: the counts of directory.spec.ts stay those of the seed.
 */

async function expectNoSeriousViolation(page: Page) {
  await expect(page).toHaveTitle(/.+/);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(
    blocking.map((v) => `${v.id} : ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
  ).toEqual([]);
}

/** « 45 bénévoles », above the list. */
const total = (page: Page) => page.getByRole("status").filter({ hasText: /^\d+ bénévoles?$/ });

/**
 * Two screens that must give the same number. Another spec, run at the same
 * time, may add somebody between the two: then both are read again. A real
 * difference stays, and fails.
 */
const sameNumbers = (compare: () => Promise<void>) =>
  expect(compare).toPass({ timeout: 25_000, intervals: [500] });

test("les quatre onglets s'ouvrent, un seul est choisi", async ({ page }) => {
  await loginAs(page, "sans-fonction");
  await page.goto("/benevoles");
  const tabs = sectionNav(page).getByRole("link");
  await expect(tabs).toHaveText(["Annuaire", "Suivi", "Compétences", "Missions"]);
  for (const [tab, url] of [
    ["Suivi", /\/benevoles\/suivi$/],
    ["Compétences", /\/benevoles\/competences$/],
    ["Missions", /\/benevoles\/missions$/],
    ["Annuaire", /\/benevoles$/],
  ] as const) {
    await sectionNav(page).getByRole("link", { name: tab, exact: true }).click();
    await expect(page).toHaveURL(url);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(tab);
  }
});

test("les anciennes adresses ouvrent les nouvelles pages, avec leurs filtres", async ({ page }) => {
  await loginAs(page, "topaze");
  for (const [old, url, tab] of [
    ["/formations/trouver", /\/benevoles$/, "Annuaire"],
    [
      "/formations/trouver?c1=PSE&c2=&c3=PSC&sans=ECG",
      /\/benevoles\?avec=PSE,PSC&sans=ECG$/,
      "Annuaire",
    ],
    ["/formations/matrice", /\/benevoles\/competences\?vue=tableau$/, "Compétences"],
    [
      "/formations/matrice?categorie=SECOURS",
      /\/benevoles\/competences\?vue=tableau&categorie=SECOURS$/,
      "Compétences",
    ],
    ["/candidats/suivi", /\/benevoles\/suivi$/, "Suivi"],
    ["/candidats/suivi?responsable=moi", /\/benevoles\/suivi\?responsable=moi$/, "Suivi"],
  ] as const) {
    await page.goto(old);
    await expect(page, old).toHaveURL(url);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(tab);
  }
});

test("chaque page : axe, et aucun défilement horizontal", async ({ page }) => {
  await loginAs(page, "topaze");
  for (const path of [
    "/benevoles",
    "/benevoles/suivi",
    "/benevoles/suivi?voir=relancer&tous=1",
    "/benevoles/competences",
    "/benevoles/competences?competence=PSE",
    "/benevoles/competences?vue=tableau",
  ]) {
    await page.goto(path);
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  }
});

test("une compétence, puis ses bénévoles dans l'annuaire", async ({ page }, testInfo) => {
  await loginAs(page, "laser");
  await sameNumbers(async () => {
    await page.goto("/benevoles/competences");
    await page.getByRole("link", { name: /^PSE\b/ }).click();
    await expect(page).toHaveURL(/competence=PSE$/);
    // Beside the list on a computer, in a dialog on a phone.
    const people = isMobileProject(testInfo)
      ? page.getByRole("dialog", { name: "PSE" })
      : page.getByRole("region", { name: "PSE" });
    const able = Number.parseInt(await people.getByText(/^\d+ personnes? peu/).innerText(), 10);
    expect(able).toBeGreaterThan(0);
    await people.getByRole("link", { name: "Voir dans l'annuaire" }).click();
    await expect(page).toHaveURL(/\/benevoles\?avec=PSE$/);
    await expect(total(page)).toHaveText(new RegExp(`^${String(able)} bénévoles?$`));
  });
});

test("PSE sans ECG depuis le panneau, puis retour depuis une fiche", async ({ page }) => {
  await loginAs(page, "topaze");
  await sameNumbers(async () => {
    await page.goto("/benevoles");
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filtres" });
    await panel
      .getByRole("group", { name: "Avec" })
      .getByRole("button", { name: "PSE", exact: true })
      .click();
    // ECG is not among the skills shown first.
    const without = panel.getByRole("group", { name: "Sans" });
    await without.getByRole("button", { name: "Toutes les compétences" }).click();
    await without.getByRole("button", { name: "ECG", exact: true }).click();
    await expect(page).toHaveURL(/avec=PSE&sans=ECG$/);
    await panel.getByRole("button", { name: /^Voir/ }).click();
    await expect(panel).toBeHidden();
    const found = await total(page).innerText();
    await page.locator("a[href^='/benevoles/P-']:visible").first().click();
    await page.waitForURL(/\/benevoles\/P-\d+/);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Annuaire");
    await page.goBack();
    await expect(page).toHaveURL(/avec=PSE&sans=ECG$/);
    await expect(page.getByRole("button", { name: "Filtres 2" })).toBeVisible();
    await expect(total(page)).toHaveText(found);
  });
});

test("l'export contient les personnes de la liste filtrée", async ({ page }) => {
  await loginAs(page, "action");
  await sameNumbers(async () => {
    await page.goto("/benevoles?avec=PSE&sans=ECG");
    const people = Number.parseInt(await total(page).innerText(), 10);
    expect(people).toBeGreaterThan(0);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Exporter la liste (CSV)" }).click(),
    ]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    const lines = Buffer.concat(chunks).toString("utf8").trim().split(/\r?\n/);
    // The first line holds the titles of the columns.
    expect(lines).toHaveLength(people + 1);
  });
});
