import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousViolation } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs, sectionNav } from "./helpers";

/*
 * « Chiffres », for everybody: « Effectifs », then « Activité ». Each figure
 * opens the list of what it counts: same total.
 */

const people = (n: number) => `${String(n)} ${n >= 2 ? "personnes" : "personne"}`;
const block = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** The link above the title, not the tab: it keeps the period. */
const backToFigures = (page: Page) =>
  page.getByRole("main").locator('a[href^="/chiffres?"]', { hasText: "Effectifs" }).click();

/** The list has as many people as the figure said. */
async function expectListOf(page: Page, n: number) {
  await expect(page).toHaveURL(/\/chiffres\/liste\?/);
  const main = page.getByRole("main");
  if (n === 0) {
    await expect(main.getByText("Personne dans cette liste.")).toBeVisible();
    return;
  }
  await expect(main.getByText(people(n), { exact: true })).toBeVisible();
  await expect(main.locator('li a[href^="/benevoles/P-"]')).toHaveCount(n);
}

test("les effectifs : une carte en vert, « Bénurs » ouvre la bonne liste", async ({ page }) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Chiffres");
  await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Effectifs");
  for (const name of ["Évolution sur 12 mois", "Arrivées et départs", "Fidélisation"]) {
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await expect(page.locator('[data-variant="highlight"]')).toHaveCount(1);
  await expect(page.locator('[data-variant="highlight"]')).toContainText("Secouristes");
  await expectNoSeriousViolation(page);
  await expectNoHorizontalScroll(page);

  const benurs = page.getByTestId("indicator-BENURS");
  const value = Number(await benurs.locator("p.font-display").innerText());
  expect(value).toBeGreaterThan(0);
  await benurs.click();
  await expect(page).toHaveURL(/\/benevoles\?indicateur=BENURS$/);
  await expect(page.getByRole("button", { name: "Retirer : Bénurs" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^\d+ bénévoles?$/ })).toHaveText(
    `${String(value)} ${value > 1 ? "bénévoles" : "bénévole"}`,
  );
});

test("une barre et un mois ouvrent leur liste, la période reste au retour", async ({ page }) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  await page.getByRole("link", { name: "Année précédente" }).click();
  await expect(page).toHaveURL(/\/chiffres\?periode=precedente$/);
  await expect(page.getByRole("link", { name: "Année précédente" })).toHaveAttribute(
    "aria-current",
    "true",
  );

  const arrivals = block(page, "Arrivées et départs").getByRole("link", { name: /^Arrivées \d+$/ });
  const arrived = Number(/\d+/.exec(await arrivals.innerText())?.[0]);
  await arrivals.click();
  await expectListOf(page, arrived);
  await expectNoSeriousViolation(page);
  await expectNoHorizontalScroll(page);
  await backToFigures(page);
  await expect(page).toHaveURL(/\/chiffres\?periode=precedente$/);

  // One month of the trend, from the table under the bars.
  const trend = block(page, "Évolution sur 12 mois");
  await trend.getByRole("link", { name: "Effectif", exact: true }).click();
  await expect(page).toHaveURL(/periode=precedente&evolution=effectif$/);
  await trend.getByText("Voir les données").click();
  const month = trend.getByRole("row").nth(3).getByRole("link");
  const there = Number(/\d+/.exec(await month.innerText())?.[0]);
  expect(there).toBeGreaterThan(0);
  await month.click();
  await expectListOf(page, there);
  await backToFigures(page);
  await expect(page).toHaveURL(/periode=precedente&evolution=effectif$/);
});

test("sur téléphone, les blocs du bas sont repliés ; « Ancienneté » ouvre sa liste", async ({
  page,
}, testInfo) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  const seniority = block(page, "Ancienneté");
  const band = seniority.getByRole("link", { name: /^1 à 3 ans/ });
  if (isMobileProject(testInfo)) {
    await expect(band).toBeHidden();
    await seniority.getByText("Ancienneté", { exact: true }).click();
  }
  await expect(band).toBeVisible();
  const n = Number(/(\d+)\s+personne/.exec(await band.innerText())?.[1]);
  await band.click();
  await expectListOf(page, n);
});

test("mêmes chiffres avec ou sans fonction, et rien par fonction", async ({ page }) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  const strength = page.getByTestId("indicator-SECOURISTES").locator("p.font-display");
  const reference = await strength.innerText();
  const blocks = await page.getByRole("heading", { level: 2 }).allInnerTexts();
  for (const key of ["format-diamant", "sans-fonction"]) {
    await page.context().clearCookies();
    await loginAs(page, key);
    await page.goto("/chiffres");
    await expect(strength).toHaveText(reference);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(blocks);
  }
});

const ACTIVITY = "/chiffres/activite?periode=annee&type=poste";
/** The missions, or the people, of a list of « Activité ». */
const rows = (page: Page) =>
  page.getByRole("main").locator('li a[href^="/benevoles/missions/"], li a[href^="/benevoles/P-"]');

test("« Activité » : « Sans mission » et un mois ouvrent leur liste, la période et le type restent", async ({
  page,
}) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  await sectionNav(page).getByRole("link", { name: "Activité" }).click();
  await expect(page).toHaveURL(/\/chiffres\/activite$/);
  await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Activité");
  await expect(page.locator('[data-variant="highlight"]')).toHaveCount(1);

  // Before 6 months of missions the card says when it starts, without a list.
  const idle = page.getByRole("main").getByRole("listitem").filter({ hasText: "Sans mission" });
  if ((await idle.getByRole("link").count()) === 0) {
    await expect(idle).toContainText(/Trop tôt.*à partir du \d{2}\/\d{2}\/\d{4}/s);
  } else {
    const people = Number(await idle.locator("p.font-display").innerText());
    await idle.getByRole("link").click();
    await expect(page).toHaveURL(/voir=sans-mission/);
    await expect(rows(page)).toHaveCount(people);
  }

  await page.goto("/chiffres/activite");
  await page.getByRole("link", { name: "Année précédente" }).click();
  await expect(page).toHaveURL(/periode=precedente$/);
  await page.getByRole("link", { name: "12 mois glissants" }).click();
  await expect(page).toHaveURL(/periode=12mois$/);
  await page.getByRole("navigation", { name: "Type de mission" }).getByText("Postes").click();
  await expect(page).toHaveURL(/periode=12mois&type=poste$/);

  await page.getByText("Voir les données").click();
  const month = page.getByRole("link", { name: /^[1-9]\d* missions?, / }).first();
  const done = Number(/\d+/.exec(await month.innerText())?.[0]);
  await month.click();
  await expect(page).toHaveURL(/periode=12mois&type=poste&voir=missions&mois=\d{4}-\d{2}$/);
  await expect(rows(page)).toHaveCount(done);
  await page.getByRole("main").locator('a[href^="/chiffres/activite?"]').click();
  await expect(page).toHaveURL(/\/chiffres\/activite\?periode=12mois&type=poste$/);
});

test("« Activité » : le nombre de missions d'une personne ouvre ses missions", async ({ page }) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres/activite");
  const hers = page.locator('#classement a[href*="personne=P-"]:visible').first();
  const done = Number(/\d+/.exec(await hers.innerText())?.[0]);
  expect(done).toBeGreaterThan(0);
  await hers.click();
  await expect(page).toHaveURL(/voir=missions&personne=P-\d+$/);
  await expect(rows(page)).toHaveCount(done);
});

test("les quatre pages : axe, pas de défilement horizontal, un onglet choisi, utilisables au clavier", async ({
  page,
}) => {
  await loginAs(page, "topaze");
  for (const [path, tab] of [
    ["/chiffres", "Effectifs"],
    ["/chiffres/liste?voir=arrivees&periode=12mois", "Effectifs"],
    [ACTIVITY, "Activité"],
    ["/chiffres/activite/liste?voir=personnes&periode=12mois", "Activité"],
  ] as const) {
    await page.goto(path);
    await expect(sectionNav(page).getByRole("link")).toHaveText(["Effectifs", "Activité"]);
    await expect(sectionNav(page).locator("[aria-current='page']")).toHaveText(tab);
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);
  }

  // A figure, then the way back, without a mouse.
  await page.goto("/chiffres");
  const arrivals = block(page, "Arrivées et départs").getByRole("link", { name: /^Arrivées \d+$/ });
  await arrivals.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(arrivals).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/chiffres\/liste\?voir=arrivees/);
  await page.goto("/chiffres/activite");
  const data = page.getByText("Voir les données");
  await data.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("table", { name: /par mois$/ })).toBeVisible();
  await page.keyboard.press("Tab");
  // Too wide for a phone, the table is a stop of its own, to scroll it.
  const scroller = page.getByRole("region", { name: "Missions par mois (défilement au clavier)" });
  if (await scroller.evaluateAll((all) => all.includes(document.activeElement as HTMLElement)))
    await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveAttribute("href", /voir=missions&mois=/);
});
