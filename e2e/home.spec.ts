import { expect, test } from "@playwright/test";
import { loginAs, sectionNav } from "./helpers";
import { formatDayWithWeekday } from "../src/lib/dates";

test.describe("Aujourd'hui", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "topaze");
  });

  test("affiche la date, ma liste et ce qui est à corriger, sans graphique", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Aujourd'hui");
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Ma liste");
    await expect(page.getByRole("main")).toContainText(formatDayWithWeekday(new Date()));
    await expect(page.getByTestId("today-line").first()).toBeVisible();
    // One yellow card, the same on every screen.
    await expect(page.locator("[data-variant=highlight]:visible")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Ajouter", exact: true })).toBeVisible();
    await expect(page.getByTestId("fake-data")).toHaveText("Données fictives");
    await expect(page.getByRole("region", { name: "À corriger" })).toBeVisible();
    await expect(page.getByRole("region", { name: "À venir" })).toBeVisible();
    await expect(page.getByTestId("dlus-dashboard")).toHaveCount(0);
  });

  test("un compteur montre ses lignes seules, puis toute la liste ; un seul bouton par ligne", async ({
    page,
  }) => {
    const cards = page.getByRole("navigation", { name: "Choisir quoi afficher" });
    const highlighted = page.locator("[data-variant=highlight]:visible");
    await expect(highlighted).toContainText("En retard");
    const lines = page.getByTestId("today-line");
    const figures = cards.getByRole("link").filter({ hasNotText: "À corriger" });
    /** All the lines, 50 a group at most, as the three figures say; read in one go. */
    const everything = () =>
      expect
        .poll(async () => {
          const texts = await figures.or(lines).allTextContents();
          const said = texts.slice(0, 3).map((text) => Number(/\d+/.exec(text)?.[0]));
          const expected = said.reduce((sum, n) => sum + Math.min(n, 50), 0);
          return expected > 0 && texts.length - 3 === expected
            ? "same"
            : `${said.join(" + ")} said, ${String(texts.length - 3)} listed`;
        })
        .toBe("same");
    await everything();
    await cards.getByRole("link", { name: /^En retard/ }).click();
    await expect(page).toHaveURL(/\/\?voir=retard$/);
    await expect(cards.getByRole("link", { name: /^En retard/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(page.getByRole("region", { name: "Cette semaine" })).toHaveCount(0);
    for (const line of await page.getByTestId("today-line").all())
      await expect(line.locator("[data-line-action]")).toHaveCount(1);
    await cards.getByRole("link", { name: /^Semaine/ }).click();
    await expect(highlighted).toHaveCount(1);
    await expect(highlighted).toContainText("Semaine");
    await cards.getByRole("link", { name: /^Semaine/ }).click();
    await expect(page).toHaveURL(/:\d+\/$/);
    // Not the lines counted before: another test may give this account a task meanwhile.
    await everything();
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
