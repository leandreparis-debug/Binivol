import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousViolation } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs, sectionNav } from "./helpers";

/*
 * « Effectifs », the first tab of « Chiffres », for everybody. Each figure
 * opens the list of the people it counts: same total.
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
  await expect(page.getByText("Indicateur du tableau de bord : Bénurs")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /personnes?$/ })).toHaveText(
    people(value),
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

test("une autre fonction voit les mêmes chiffres, puis ses blocs ; sans fonction, les chiffres seuls", async ({
  page,
}) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  const strength = page.getByTestId("indicator-SECOURISTES").locator("p.font-display");
  const reference = await strength.innerText();

  await page.context().clearCookies();
  await loginAs(page, "diamant");
  await page.goto("/chiffres");
  await expect(page.getByTestId("dlus-dashboard")).toBeVisible();
  await expect(strength).toHaveText(reference);
  await expect(page.getByTestId("dashboard-DIAMANT")).toBeVisible();
  await expect(page.locator('[data-variant="highlight"]')).toHaveCount(1);

  await page.context().clearCookies();
  await loginAs(page, "sans-fonction");
  await page.goto("/chiffres");
  await expect(page.getByTestId("dlus-dashboard")).toBeVisible();
  await expect(strength).toHaveText(reference);
  await expect(page.getByTestId(/^dashboard-/)).toHaveCount(0);
});
