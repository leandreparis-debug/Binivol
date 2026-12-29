import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isMobileProject, loginAs, sectionNav } from "./helpers";

/*
 * Step 12: TOPAZE opens « À corriger » and reaches the right person page; the bell;
 * the settings screen. Runs late: it marks notifications as read and saves a
 * setting.
 */

test.describe.configure({ mode: "serial" });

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

test.describe("Alertes, rappels et réglages", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours de bureau.");
  });

  test("TOPAZE clique une alerte Haute et arrive sur la bonne fiche, au bon onglet", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page
      .getByRole("region", { name: "À corriger" })
      .getByRole("link", { name: /^Voir les \d+ alertes$/ })
      .click();
    await expect(page).toHaveURL(/\/\?voir=corriger$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Aujourd'hui");
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Ma liste");
    const high = page.getByTestId("alerts-high");
    await expect(high).toBeVisible();
    await expectNoSeriousViolation(page);

    const item = high.getByRole("listitem").filter({ hasText: "Formation expirée" }).first();
    const link = item.getByRole("link");
    const name = (await link.textContent()) ?? "";
    const href = (await link.getAttribute("href")) ?? "";
    expect(href).toMatch(/^\/benevoles\/P-\d+\?onglet=formations$/);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href.replace("?", "\\?")}$`));
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Sections de la fiche" });
    await tabs.getByRole("link", { name: "Aperçu" }).click();
    await expect(page.getByRole("region", { name: "À traiter" })).toContainText(
      /Expirée, valable jusqu'au \d\d\/\d\d\/\d{4}/,
    );

    // Filter by priority.
    await page.goto("/?voir=corriger");
    await page.getByLabel("Priorité").selectOption("LOW");
    await page.getByRole("button", { name: "Filtrer" }).click();
    await expect(page).toHaveURL(/priorite=LOW/);
    await expect(page.getByTestId("alerts-high")).toHaveCount(0);
    await expect(page.getByTestId("alerts-low")).toBeVisible();
  });

  test("« Pour moi » suit la fonction, « Toutes » montre la même chose à tout le monde", async ({
    page,
    browser,
  }) => {
    const context = await browser.newContext();
    const other = await context.newPage();
    await loginAs(page, "laser");
    // A new account without function: « sans-fonction » creates a candidate in another
    // journey, and the owner of an open candidacy follows its alerts.
    const email = `e2e.alertes.${Math.random().toString(36).slice(2, 8)}@binivol.test`;
    await page.goto("/admin/comptes");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Inviter" }) });
    await form.getByLabel("Adresse e-mail").fill(email);
    await form.getByLabel("Nom affiché").fill("Compte fictif sans alerte");
    await form.getByRole("button", { name: "Inviter" }).click();
    await expect(form.getByRole("status")).toContainText(`Compte ${email} créé.`);
    await other.goto("/connexion");
    await other.getByRole("button", { name: email }).click();
    await other.waitForURL((url) => !url.pathname.startsWith("/connexion"));
    const choice = (p: Page, name: string) =>
      p.getByRole("navigation", { name: "Alertes à afficher" }).getByRole("link", { name });
    const count = async (p: Page) => {
      const text = await p
        .getByRole("status")
        .filter({ hasText: /alertes?$/ })
        .innerText();
      return Number(/^\d+/.exec(text)?.[0]);
    };

    for (const p of [page, other]) {
      await p.goto("/?voir=corriger");
      await expect(choice(p, "Pour moi")).toHaveAttribute("aria-current", "true");
    }
    const mine = await count(page);
    expect(mine).toBeGreaterThan(0);
    expect(await count(other)).toBe(0);
    await expect(other.getByText("Rien pour toi en ce moment.")).toBeVisible();

    await choice(page, "Toutes").click();
    await other.getByRole("link", { name: "Voir toutes les alertes" }).click();
    for (const p of [page, other]) {
      await expect(p).toHaveURL(/\/\?voir=corriger&pour=tous$/);
      await expect(choice(p, "Toutes")).toHaveAttribute("aria-current", "true");
    }
    // Other journeys add and solve alerts meanwhile: both totals are read together.
    await expect(async () => {
      await Promise.all([page.reload(), other.reload()]);
      const [a, b] = await Promise.all([count(page), count(other)]);
      expect(a).toBeGreaterThan(mine);
      expect(b).toBe(a);
    }).toPass({ timeout: 15_000 });
    await context.close();
  });

  test("la cloche : rappels non lus, puis tout marquer comme lu", async ({ page }) => {
    await loginAs(page, "diamant");
    const bell = page.getByTestId("bell");
    await expect(bell).toHaveAccessibleName(/Notifications, [1-9]\d* non lues?/);
    await bell.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem").first()).toBeVisible();
    // Disabled, so half transparent, while the reminders load: axe measures the final state.
    await expect(menu.getByText("Chargement…")).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Tout marquer comme lu" })).toHaveCSS(
      "opacity",
      "1",
    );
    await expectNoSeriousViolation(page);
    await menu.getByRole("menuitem", { name: "Tout marquer comme lu" }).click();
    await expect(bell).toHaveAccessibleName("Notifications, 0 non lue");
    // Read, they are still there, with their text and date.
    await expect(menu.getByText("Non lu", { exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem").first()).toContainText(/\d{2}\/\d{2}\/\d{4}/);
    await expectNoSeriousViolation(page);
  });

  test("TOPAZE règle le récapitulatif et une règle de rappel", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/admin/reglages");
    await expect(page.getByRole("heading", { level: 1, name: "Réglages" })).toBeVisible();
    await expectNoSeriousViolation(page);
    await page.getByLabel("Récapitulatif des alertes").selectOption("WEEKLY");
    await page
      .getByLabel("Récapitulatif des alertes")
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "Enregistrer" })
      .click();
    await expect(page.getByText("Fréquence enregistrée.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Récapitulatif des alertes")).toHaveValue("WEEKLY");

    const rule = page.getByRole("form", { name: /Point de suivi à faire/ });
    await rule.getByLabel("Délai (jours)").fill("3");
    await rule.getByRole("button", { name: "Enregistrer" }).click();
    await expect(rule.getByText("Règle enregistrée.")).toBeVisible();
  });
});
