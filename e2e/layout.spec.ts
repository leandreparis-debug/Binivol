import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, isMobileProject, loginAs } from "./helpers";

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 640 },
];

const PAGES = [
  "/",
  "/benevoles",
  "/design",
  "/moi",
  "/chiffres",
  "/chiffres/activite",
  "/admin",
  "/admin/comptes",
  "/dossier/lien-invalide",
  "/connexion",
];

test.describe("Mise en page", () => {
  test.beforeEach(({ browserName }, testInfo) => {
    test.skip(
      isMobileProject(testInfo) || browserName !== "chromium",
      "Les largeurs sont fixées par le test : un seul projet (bureau) suffit.",
    );
  });

  for (const viewport of VIEWPORTS) {
    test(`aucun défilement horizontal à ${viewport.width} × ${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/connexion");
      await expectNoHorizontalScroll(page);
      await loginAs(page, "topaze");
      for (const path of PAGES.filter((p) => p !== "/connexion")) {
        await page.goto(path);
        await expectNoHorizontalScroll(page);
      }
    });
  }

  test("à 320 px, tous les liens du menu bas sont dans l'écran, le mot masqué reste lu", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await loginAs(page, "topaze");
    const links = page.getByTestId("bottom-nav").getByRole("link");
    await expect(links).toHaveCount(5);
    for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
    await expect(links.and(page.locator("[aria-current='page']"))).toHaveAccessibleName(
      /^Aujourd'hui/,
    );
  });

  test("le menu flottant ne cache ni le champ qui prend le focus, ni la fin de la page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await loginAs(page, "topaze");
    await page.goto("/admin/parametres");
    const bar = page.getByTestId("bottom-nav");
    const barTop = (await bar.boundingBox())?.y ?? 0;
    expect(barTop).toBeGreaterThan(0);
    const fields = page.locator("main").locator("input:visible, textarea:visible, button:visible");
    expect(await fields.count()).toBeGreaterThan(3);
    for (const field of await fields.all()) {
      if (await field.isDisabled()) continue;
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await field.focus();
      const box = await field.boundingBox();
      // A field taller than the free space can only show its top.
      if (box && box.height < 400) expect(box.y + box.height).toBeLessThanOrEqual(barTop);
    }
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const end = await page.locator("main > :last-child").boundingBox();
    expect((end?.y ?? 0) + (end?.height ?? 0)).toBeLessThanOrEqual(barTop);
  });

  test("zoom à 400 % (320 × 256) : le menu ne flotte plus sur la page", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await loginAs(page, "topaze");
    await expect(page.getByTestId("bottom-nav")).toHaveCSS("position", "static");
    await expectNoHorizontalScroll(page);
  });
});

test.describe("Dossier candidat (mobile)", () => {
  test.beforeEach(({ browserName }, testInfo) => {
    test.skip(
      !isMobileProject(testInfo) || browserName !== "chromium",
      "Parcours candidat sur téléphone : vérifié sur le projet mobile (390 px) uniquement.",
    );
  });

  test("la page neutre du dossier s'affiche sans session, sans débordement ni navigation", async ({
    page,
  }) => {
    await page.goto("/dossier/lien-invalide");
    await expect(
      page.getByRole("heading", { level: 1, name: "Ce lien n'est plus valable." }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });
});
