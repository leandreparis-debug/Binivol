import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers";

async function expectNoSeriousViolation(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(
    blocking.map(
      (v) => `${v.id} (${v.impact}) : ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

test.describe("Accessibilité (axe)", () => {
  test("aucune violation serious ou critical sur /connexion et la page neutre du dossier (sans session)", async ({
    page,
  }) => {
    for (const path of [
      "/connexion",
      "/connexion?error=unknown",
      "/acces",
      "/dossier/lien-invalide",
    ]) {
      await page.goto(path);
      await expectNoSeriousViolation(page);
    }
  });

  test("aucune violation serious ou critical sur les pages de TOPAZE", async ({ page }) => {
    await loginAs(page, "topaze");
    for (const path of [
      "/",
      "/benevoles",
      "/design",
      "/moi",
      "/admin/comptes",
      "/admin/courriels",
    ]) {
      await page.goto(path);
      await expectNoSeriousViolation(page);
    }
  });

  test("aucune violation serious ou critical sur une fiche introuvable (404) et un compte désactivé", async ({
    page,
  }) => {
    // No account is refused a page any more: the 403 page cannot be reached.
    await loginAs(page, "sans-fonction");
    const response = await page.goto("/benevoles/P-99999");
    expect(response?.status()).toBe(404);
    // Next.js answers a 404 met while drawing with an empty shell: React draws the whole page.
    await expect(page.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeVisible();
    await expectNoSeriousViolation(page);
    await page.context().clearCookies();
    await page.goto("/connexion?error=inactive");
    await expect(page.getByTestId("signin-error")).toBeVisible();
    await expectNoSeriousViolation(page);
  });
});
