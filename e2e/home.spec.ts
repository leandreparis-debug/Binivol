import { expect, test } from "@playwright/test";
import { loginAs, sectionNav } from "./helpers";

test.describe("Aujourd'hui", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "topaze");
  });

  test("affiche la date, les tâches, les rappels et les alertes, sans graphique", async ({
    page,
  }) => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Aujourd'hui");
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("En bref");
    const today = new Intl.DateTimeFormat("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "Europe/Paris",
    }).format(new Date());
    await expect(page.getByRole("main")).toContainText(new RegExp(today, "i"));
    await expect(page.getByRole("heading", { name: "Mes tâches" })).toBeVisible();
    await expect(page.getByTestId("fake-data")).toHaveText("Données fictives");
    await expect(page.getByRole("heading", { name: "Derniers rappels" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Alertes de ton périmètre" })).toBeVisible();
    await expect(page.locator("[data-variant='highlight']")).toHaveCount(1);
    await expect(page.getByTestId("dlus-dashboard")).toHaveCount(0);
    await expect(page.getByTestId(/^dashboard-/)).toHaveCount(0);
  });

  test("une ancienne adresse avec une période mène à Chiffres", async ({ page }) => {
    await page.goto("/?periode=annee");
    await expect(page).toHaveURL(/\/chiffres\?periode=annee$/);
    await expect(page.getByRole("link", { name: "Année civile" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // An unknown value: the default period, neither an error nor a loop.
    const response = await page.goto("/?periode=inconnue");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/chiffres\?periode=inconnue$/);
    await expect(page.getByRole("link", { name: "12 mois glissants" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  test("tous les liens et boutons visibles mesurent au moins 44 × 44 px", async ({ page }) => {
    const targets = page.locator("a:visible, button:visible");
    const count = await targets.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const box = await targets.nth(i).boundingBox();
      const name = await targets
        .nth(i)
        .evaluate((e) => e.getAttribute("aria-label") ?? e.textContent);
      expect(box, `${name} doit être visible`).not.toBeNull();
      expect(box?.width ?? 0, `${name} : largeur`).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0, `${name} : hauteur`).toBeGreaterThanOrEqual(44);
    }
  });
});

test("renvoie les en-têtes de sécurité", async ({ request }) => {
  const response = await request.get("/connexion");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["x-frame-options"]).toBe("DENY");
  expect(response.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(response.headers()["permissions-policy"]).toContain("camera=()");
  expect(response.headers()["x-powered-by"]).toBeUndefined();
});

test("GET /api/health renvoie ok sans session", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { status: string; version: string };
  expect(body.status).toBe("ok");
  expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
});
