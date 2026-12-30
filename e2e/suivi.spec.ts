import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { toParisDay } from "../src/lib/dates";
import { isoDay } from "../src/lib/todos";
import {
  expectAsManyAs,
  expectNoHorizontalScroll,
  isMobileProject,
  loginAs,
  openAction,
} from "./helpers";

/*
 * Step 11: DIAMANT does a 3-month point from « Suivi », LASER postpones one and
 * plans another, TOPAZE records a departure; then the same on a phone screen.
 * It runs late (a departure changes the directory counts) and serially (the
 * board loses the person who left).
 */

test.describe.configure({ mode: "serial" });

/** Not the people that `somebody()` made for a test running at the same time. */
const NOT_OTHERS = { hasNotText: /Essai / };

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

test.describe("Suivi des bénévoles", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours de bureau (la liste est testée par axe).");
  });

  test("DIAMANT fait un point à 3 mois depuis « Suivi » ; le prochain est planifié", async ({
    page,
  }) => {
    await loginAs(page, "diamant");
    // The old address leads to the page.
    await page.goto("/candidats/suivi?responsable=moi");
    await expect(page).toHaveURL(/\/benevoles\/suivi\?responsable=moi$/);
    await page.getByRole("link", { name: "Seulement avec moi" }).click();
    await expect(page).toHaveURL(/\/benevoles\/suivi$/);
    const points = page.getByRole("region", { name: "Points à faire" });
    await expect(points).toContainText("En retard, prévu le");
    await expect(page.getByText(/B3/)).toHaveCount(0);
    await expectNoSeriousViolation(page);

    // The card « Ce mois » filters, then shows everything again.
    const month = page.getByRole("link", { name: /^Ce mois/ });
    await month.click();
    await expect(page.getByRole("region", { name: "Points à venir ce mois" })).toBeVisible();
    await expect(page.getByRole("region", { name: "À relancer" })).toBeHidden();
    await expect(page.getByText("En retard, prévu le")).toHaveCount(0);
    await month.click();
    await expect(points).toBeVisible();

    const item = points.getByRole("listitem").filter({ hasText: "Point à 3 mois" }).first();
    const link = item.getByRole("link");
    const name = (await link.textContent()) ?? "";
    const address = (await link.getAttribute("href")) ?? "";
    await item.getByRole("button", { name: `Faire le point avec ${name}` }).click();
    const dialog = page.getByRole("dialog", { name });
    await dialog.getByLabel("Ce qui s'est dit").fill("Point fictif : tout se passe bien.");
    await expect(dialog.getByRole("button", { name: "Dans un an" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expectNoSeriousViolation(page);
    await dialog.getByRole("button", { name: "Enregistrer le point" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Point fait avec" })).toBeVisible();
    await expect(points.getByRole("link", { name })).toHaveCount(0);
    await expect(page.getByText("Point fictif : tout se passe bien.")).toHaveCount(0);

    // What was said is on her page only, with the next point.
    await page.goto(address);
    await expect(page.getByText("Point fictif : tout se passe bien.")).toBeVisible();
    await expect(page.getByText("Point annuel").first()).toBeVisible();
    await expectNoSeriousViolation(page);
  });

  test("LASER reporte un point, puis planifie avec une personne à relancer", async ({ page }) => {
    await loginAs(page, "laser");
    await page.goto("/benevoles/suivi?voir=retard");
    const late = page.getByRole("region", { name: "Points en retard" });
    const lateItem = late.getByRole("listitem").filter(NOT_OTHERS).first();
    const lateName = (await lateItem.getByRole("link").textContent()) ?? "";
    await lateItem.getByRole("button", { name: /^Faire/ }).click();
    await page.getByRole("button", { name: "Reporter d'une semaine" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Point reporté au" })).toBeVisible();
    await expect(late.getByRole("link", { name: lateName })).toHaveCount(0);

    await page.goto("/benevoles/suivi?voir=relancer");
    const callBack = page.getByRole("region", { name: "À relancer" });
    await expect(callBack).toContainText("Sans mission ni point depuis 3 mois.");
    // 20 people first, then everybody; the card counts them all.
    await expect(callBack.getByRole("listitem")).toHaveCount(20);
    const all = callBack.getByRole("link", { name: /^Voir tout \(\d+\)$/ });
    const total = Number(/\d+/.exec((await all.textContent()) ?? "")?.[0]);
    const card = page.getByRole("link", { name: /^À relancer/ });
    await expect(card).toContainText(String(total));
    await all.click();
    await expect(page).toHaveURL(/voir=relancer&tous=1$/);
    // Not the total read before: another test may add or remove somebody meanwhile.
    await expectAsManyAs(card, callBack.getByRole("listitem"), 21);
    await expectNoSeriousViolation(page);
    const item = callBack.getByRole("listitem").filter(NOT_OTHERS).first();
    const name = (await item.getByRole("link").first().textContent()) ?? "";
    await item.getByRole("button", { name: `Planifier un point avec ${name}` }).click();
    const dialog = page.getByRole("dialog", { name });
    await expectNoSeriousViolation(page);
    await dialog.getByRole("button", { name: "Planifier le point" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Point prévu" })).toContainText(name);
    await expect(callBack.getByRole("link", { name, exact: true })).toHaveCount(0);

    await page.goto("/benevoles/suivi?voir=mois");
    const month = page.getByRole("region", { name: "Points à venir ce mois" });
    await expect(month.getByRole("link", { name: lateName })).toBeVisible();
    await expect(
      month.getByRole("listitem").filter({ hasText: name }).filter({ hasText: "Point de suivi" }),
    ).toHaveCount(1);
  });

  test("TOPAZE enregistre un départ : nominations closes", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles/suivi");
    const item = page
      .getByRole("region", { name: "Points à faire" })
      .getByRole("listitem")
      .filter({ hasText: "Point annuel" })
      .filter(NOT_OTHERS)
      .first();
    await item.getByRole("link").click();
    await expect(page).toHaveURL(/onglet=activite#suivi$/);

    await openAction(page, "Changer le statut");
    const dialog = page.getByRole("dialog");
    await dialog.locator("#status-choice").selectOption("LEFT");
    await dialog.locator("#left-at").fill(new Date().toISOString().slice(0, 10));
    await dialog.locator("#left-reason").selectOption("MOVED");
    await expect(
      dialog.getByRole("checkbox", { name: "Terminer les nominations en cours à cette date" }),
    ).toBeChecked();
    // Mentorships are still closed, without a word: they left the page.
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await expectNoSeriousViolation(page);
    await dialog.getByRole("button", { name: "Enregistrer le statut" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Parti(e)").first()).toBeVisible();
    await expect(page.getByText(/Départ le .*(Déménagement)/)).toBeVisible();
  });

  test.describe("à 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("LASER planifie un point depuis « À relancer », le reporte, puis le fait", async ({
      page,
    }) => {
      await loginAs(page, "laser");
      await page.goto("/benevoles/suivi?voir=relancer");
      const callBack = page.getByRole("region", { name: "À relancer" });
      const plan = callBack
        .getByRole("listitem")
        .filter(NOT_OTHERS)
        .first()
        .getByRole("button", { name: /^Planifier un point avec / });
      const name = ((await plan.getAttribute("aria-label")) ?? "").replace(
        "Planifier un point avec ",
        "",
      );
      await expectNoHorizontalScroll(page);
      await plan.click();
      const dialog = page.getByRole("dialog", { name });
      await dialog.getByLabel("Date du point").fill(isoDay(toParisDay()));
      await expectNoHorizontalScroll(page);
      await dialog.getByRole("button", { name: "Planifier le point" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Point prévu" })).toContainText(name);
      await expect(callBack.getByRole("link", { name, exact: true })).toHaveCount(0);

      await page.goto("/benevoles/suivi?voir=mois");
      const month = page.getByRole("region", { name: "Points à venir ce mois" });
      const start = month.getByRole("button", { name: `Faire le point avec ${name}` });
      await start.click();
      await expectNoHorizontalScroll(page);
      await expectNoSeriousViolation(page);
      await dialog.getByRole("button", { name: "Reporter d'une semaine" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("status").filter({ hasText: "Point reporté au" })).toBeVisible();

      await start.click();
      // Already a week away: nothing to postpone.
      await expect(dialog.getByRole("button", { name: "Reporter d'une semaine" })).toHaveCount(0);
      await dialog.getByLabel("Ce qui s'est dit").fill("Point fictif sur téléphone.");
      await dialog.getByRole("button", { name: "Enregistrer le point" }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole("status").filter({ hasText: `Point fait avec ${name}` }),
      ).toBeVisible();
      await expect(month.getByRole("link", { name })).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });
  });
});
