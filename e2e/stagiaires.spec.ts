import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createCandidate, fictitious, finishArrival } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs, sectionNav } from "./helpers";

/*
 * Lot 6: the list of the trainees and the page of one of them, at 390 px and
 * on desktop. What writes creates its own person.
 */

const LIST = "/parcours/stagiaires";
/** A trainee of the seed: the candidates of `candidates.spec.ts` join the list with their NIVOL. */
const row = (page: Page, text: RegExp) =>
  page.getByRole("row").filter({ hasText: text, hasNotText: /Fictif/ });

async function expectNoAxeViolation(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await loginAs(page);
});

test("les cartes filtrent la liste, qui dit autant de personnes", async ({ page }) => {
  await page.goto(LIST);
  await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(/^Stagiaires \d+$/);
  await expectNoHorizontalScroll(page);
  const cards = page.getByRole("navigation", { name: "Filtrer les stagiaires" });
  const steps = [
    ["Matériel", "materiel", "Matériel à découvrir"],
    ["PSE", "pse", "PSE, prêts ou inscrits"],
  ] as const;
  for (const [label, key, title] of steps) {
    await cards.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`etape=${key}$`));
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    const count = /\d+/.exec(await cards.getByRole("link", { name: label }).innerText())?.[0];
    await expect(page.locator("tbody tr")).toHaveCount(Number(count));
  }
  await cards.getByRole("link", { name: "PSE" }).click();
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
});

test("le PSE attend les deux parcours, le poste attend le matériel", async ({ page }, info) => {
  await page.goto(LIST);
  await row(page, /Matériel le /)
    .getByRole("rowheader")
    .getByRole("link")
    .click();
  await expect(page.getByText("Après la découverte du matériel")).toBeVisible();
  await expect(page.getByRole("region", { name: "PSE" })).toContainText("Encore à régler :");
  await expect(page.getByRole("button", { name: /^Inscrire au PSE/ })).toHaveCount(0);
  // As on the person page: a call on a phone, the number on a computer.
  const call = isMobileProject(info)
    ? page.getByRole("link", { name: /^Appeler/ })
    : page.getByRole("button", { name: /^Téléphone/ });
  await expect(call).toBeVisible();
});

test("matériel, poste, tronc commun, puis journal d'un stagiaire", async ({ page }, info) => {
  test.setTimeout(90_000);
  const mobile = isMobileProject(info);
  // Its own person, not one of the seed: a second try starts from the beginning too.
  const who = fictitious("Etapes");
  const ref = await createCandidate(page, who);
  await finishArrival(page, ref, who.lastName);
  await page.goto(`${LIST}/${ref}`);
  const field = page.getByRole("region", { name: "Terrain" });

  await field.getByRole("button", { name: /^Fixer une date/ }).click();
  const gear = page.getByRole("dialog", { name: "Découverte du matériel" });
  await gear.getByRole("radio", { name: "Faite" }).check();
  await expectNoAxeViolation(page);
  await gear.getByRole("button", { name: "Enregistrer" }).click();
  await expect(gear).toBeHidden();
  await expect(field.getByText(/^Fait le /)).toBeVisible();

  await field.getByRole("button", { name: /^Choisir un poste/ }).click();
  const posts = page.getByRole("dialog", { name: "Choisir un poste" });
  await expect(posts.getByRole("link", { name: "Une autre date" })).toBeVisible();
  await expectNoAxeViolation(page);
  await posts
    .getByRole("button", { name: /^Choisir / })
    .first()
    .click();
  await expect(posts).toBeHidden();
  await expect(field.getByText(/^Prévu le /)).toBeVisible();
  await expect(field.getByRole("link", { name: /^Voir la mission/ })).toBeVisible();

  if (!mobile) {
    const core = page.getByRole("region", { name: "Tronc commun" });
    await core.getByRole("button", { name: /^Inscrire en TCAU/ }).click();
    const register = page.getByRole("dialog", { name: "Inscrire en TCAU" });
    await expectNoAxeViolation(page);
    await register.getByRole("button", { name: "Inscrire", exact: true }).click();
    await expect(register).toBeHidden();
    await expect(core.getByRole("button", { name: /^Valider TCAU/ })).toBeVisible();
  }

  await page
    .getByRole("navigation", { name: "Étapes ou journal" })
    .getByRole("link", { name: "Journal" })
    .click();
  await expect(page).toHaveURL(/onglet=journal$/);
  const text = `Essai ${mobile ? "téléphone" : "ordinateur"} (fictif)`;
  await page.getByRole("textbox", { name: /Ajouter un commentaire/ }).fill(text);
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  const comment = page.getByRole("listitem").filter({ hasText: text });
  await expect(comment).toBeVisible();
  await expectNoHorizontalScroll(page);
  await comment.getByRole("button", { name: /^Retirer/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Retirer" }).click();
  await expect(comment).toHaveCount(0);
});
