import { expect, test } from "@playwright/test";
import { isMobileProject, loginAs, mainNav, sectionNav } from "./helpers";

// The same five sections for everybody: each opens on its first page.
const SECTIONS = [
  { url: /\/benevoles$/, label: "Bénévoles" },
  { url: /\/parcours\/candidats$/, label: "Parcours" },
  { url: /\/formations$/, label: "Formations" },
  { url: /\/chiffres$/, label: "Chiffres" },
  { url: /:\d+\/$/, label: "Aujourd'hui" },
];

test.describe("Navigation (TOPAZE)", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "topaze");
  });

  test("chaque rubrique est accessible et aria-current suit", async ({ page }, testInfo) => {
    const nav = mainNav(page, testInfo);
    await expect(nav.getByRole("link")).toHaveCount(SECTIONS.length);
    for (const section of SECTIONS) {
      await nav.getByRole("link", { name: section.label }).click();
      await expect(page).toHaveURL(section.url);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(section.label);
      const current = nav.locator("a[aria-current='page']");
      await expect(current).toHaveCount(1);
      await expect(current).toContainText(section.label);
    }
  });

  test("les onglets de la rubrique mènent à ses pages", async ({ page }) => {
    await page.goto("/benevoles");
    await sectionNav(page).getByRole("link", { name: "Suivi" }).click();
    await expect(page).toHaveURL(/\/benevoles\/suivi$/);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Suivi");
    await page.goto("/parcours");
    await expect(page).toHaveURL(/\/parcours\/candidats$/);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(/^Candidats \d+$/);
    await sectionNav(page).getByRole("link", { name: "Stagiaires" }).click();
    await expect(page).toHaveURL(/\/parcours\/stagiaires$/);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(/^Stagiaires \d+$/);
    await expect(page.getByRole("heading", { name: "Tous les stagiaires" })).toBeVisible();
  });

  test("le menu bas remplace celui du bandeau sous 1024 px", async ({ page }) => {
    const bottomNav = page.getByTestId("bottom-nav");
    const headerNav = page.getByRole("navigation", { name: "Navigation principale", exact: true });
    await page.setViewportSize({ width: 1023, height: 768 });
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.getByRole("link")).toHaveCount(5);
    await expect(headerNav).toBeHidden();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(bottomNav).toBeHidden();
    await expect(headerNav).toBeVisible();
  });

  test("la rubrique ouverte est plus grasse que les autres à chaque largeur", async ({ page }) => {
    const links = page
      .getByRole("navigation", { name: "Navigation principale", exact: true })
      .getByRole("link");
    for (const width of [1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 768 });
      const weights = await links.evaluateAll((all) =>
        all.map((a) => getComputedStyle(a).fontWeight),
      );
      expect(weights, `${width} px`).toEqual(["700", "600", "600", "600", "600"]);
    }
  });

  test("le menu du compte ouvre Administration, puis Comptes", async ({ page }) => {
    await page.getByRole("button", { name: /Menu du compte/ }).click();
    await page.getByRole("menuitem", { name: /Administration/ }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { level: 1, name: "Administration" })).toBeVisible();
    await page.getByRole("link", { name: /^Comptes/ }).click();
    await expect(page).toHaveURL(/\/admin\/comptes$/);
  });

  test("la première tabulation atteint « Aller au contenu », Entrée y place le focus", async ({
    page,
  }) => {
    await page.goto("/benevoles");
    const skip = page.getByRole("link", { name: "Aller au contenu" });
    await expect(skip).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(page.locator("main#contenu")).toBeFocused();
    await expect(skip).not.toBeInViewport();
  });

  test("la recherche ouvre l'annuaire", async ({ page }, testInfo) => {
    if (isMobileProject(testInfo)) {
      await page.getByRole("link", { name: "Chercher un bénévole" }).click();
      await expect(page).toHaveURL(/\/benevoles$/);
      return;
    }
    const field = page.getByRole("searchbox", { name: "Nom, prénom ou NIVOL" }).first();
    await field.fill("martin");
    await field.press("Enter");
    await expect(page).toHaveURL(/\/benevoles\?q=martin$/);
  });

  test("une route inconnue mène à la 404 personnalisée", async ({ page }) => {
    const response = await page.goto("/cette-page-n-existe-pas");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeVisible();
    await page.getByRole("link", { name: "Retour à Aujourd'hui" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Aujourd'hui" })).toBeVisible();
  });

  test("une erreur dans une page affiche error.tsx sans pile technique", async ({ page }) => {
    await page.goto("/design/erreur");
    const alert = page.getByTestId("error-boundary");
    await expect(alert).toContainText("Une erreur est survenue");
    await expect(alert).not.toContainText("Erreur de démonstration");
    await expect(page.locator("body")).not.toContainText(/\bat \w+ \(/);
  });
});

test("un compte sans fonction a les cinq rubriques et toute l'administration", async ({
  page,
}, testInfo) => {
  await loginAs(page, "sans-fonction");
  const nav = mainNav(page, testInfo);
  for (const section of SECTIONS) {
    await nav.getByRole("link", { name: section.label }).click();
    await expect(page).toHaveURL(section.url);
  }
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await expect(page.getByRole("menuitem", { name: "Mon compte" })).toBeVisible();
  await page.getByRole("menuitem", { name: /Administration/ }).click();
  await expect(page).toHaveURL(/\/admin$/);
  for (const line of ["Comptes", "Purge RGPD", "Journaux"]) {
    await expect(page.getByRole("link", { name: new RegExp(`^${line}`) })).toBeVisible();
  }
});

test("sans session, une page de l'app renvoie vers /connexion", async ({ page }) => {
  for (const path of ["/", "/benevoles", "/moi", "/admin", "/admin/comptes"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/connexion$/);
  }
});

test("sans session, la 404 mène à la connexion", async ({ page }) => {
  expect((await page.goto("/acces/inconnu"))?.status()).toBe(404);
  await page.getByRole("link", { name: "Aller à la connexion" }).click();
  await expect(page).toHaveURL(/\/connexion$/);
});
