import { expect, test } from "@playwright/test";
import { expectNoSeriousViolation } from "./dossierFlow";
import { isMobileProject, loginAs } from "./helpers";

/*
 * Step 16: the DLUS dashboard, on /chiffres, for everybody. Each figure opens the
 * directory filtered on the people it counts: same total.
 */

test("le DLUS voit les trois zones ; « Bénurs » ouvre la bonne liste", async ({
  page,
}, testInfo) => {
  await loginAs(page, "topaze");
  await page.goto("/chiffres");
  const dashboard = page.getByTestId("dlus-dashboard");
  await expect(dashboard.getByRole("heading", { name: "Effectifs opérationnels" })).toBeVisible();
  await expect(dashboard.getByRole("heading", { name: "Arrivées", exact: true })).toBeVisible();
  await expect(
    dashboard.getByRole("heading", { name: "Dernières inscriptions en formation" }),
  ).toBeVisible();
  // One highlighted figure on the screen: « Secouristes ».
  await expect(page.locator('[data-variant="highlight"]')).toHaveCount(1);
  await expect(page.locator('[data-variant="highlight"]')).toContainText("Secouristes");
  if (!isMobileProject(testInfo)) await expectNoSeriousViolation(page);

  const benurs = page.getByTestId("indicator-BENURS");
  const value = (await benurs.locator("p.font-display").innerText()).trim();
  expect(Number(value)).toBeGreaterThan(0);
  await benurs.click();
  await expect(page).toHaveURL(/\/benevoles\?indicateur=BENURS$/);
  await expect(page.getByRole("button", { name: "Retirer : Bénurs" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^\d+ bénévoles?$/ })).toHaveText(
    `${value} ${Number(value) > 1 ? "bénévoles" : "bénévole"}`,
  );

  // The period selector of « Arrivées ».
  await page.goto("/chiffres");
  await page.getByRole("link", { name: "Année précédente" }).click();
  await expect(page).toHaveURL(/\/chiffres\?periode=precedente$/);
  await expect(page.getByRole("link", { name: "Année précédente" })).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("une autre fonction voit le même tableau DLUS, puis ses blocs ; sans fonction, le tableau seul", async ({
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
