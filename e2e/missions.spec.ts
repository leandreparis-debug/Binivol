import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { toParisDay } from "../src/lib/dates";
import { isoDay } from "../src/lib/todos";
import { expectNoSeriousViolation } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs, mainNav, sectionNav } from "./helpers";

/*
 * Lot 4: a mission from its creation to the attendance, at 390 px and on
 * desktop. Each test uses the missions it created (fictitious names).
 */

test.describe.configure({ mode: "serial" });

const LIST = "/benevoles/missions";
/** Paris day, `offset` days from today, as a date field wants it. */
const day = (offset: number) => isoDay(new Date(toParisDay().getTime() + offset * 86_400_000));
const missionName = (what: string, info: TestInfo) =>
  `${what} (essai ${isMobileProject(info) ? "téléphone" : "ordinateur"})`;

/** The button stays in view, above the floating menu on a phone. */
async function expectInView(button: Locator, page: Page, info: TestInfo) {
  const box = await button.boundingBox();
  if (!box) throw new Error("bouton invisible");
  const menu = isMobileProject(info) ? await mainNav(page, info).boundingBox() : null;
  const bottom = menu?.y ?? page.viewportSize()?.height ?? 0;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(bottom);
}

async function createMission(
  page: Page,
  info: TestInfo,
  input: { name: string; date: string; people: number },
) {
  await page.goto(LIST);
  await page.getByRole("link", { name: "Ajouter une mission" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nouvelle mission" })).toBeVisible();
  const save = page.getByRole("button", { name: "Enregistrer la mission" });
  await expectInView(save, page, info);
  await page.getByRole("textbox", { name: "Nom", exact: true }).fill(input.name);
  await page.getByLabel(/^Date/).fill(input.date);
  await page.getByLabel(/^Début/).fill("22:00");
  await page.getByLabel(/^Fin/).fill("04:30");
  await expect(page.getByText("6 h 30 d'engagement, fin le lendemain")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Pour" }).getByText("Autre", { exact: true }).click();
  await page.getByRole("textbox", { name: "Précise" }).fill("UL fictive");
  await page.getByLabel(/^Lieu/).fill("Gymnase (fictif)");
  const past = input.date < day(0);
  await expect(
    page.getByRole("heading", { name: past ? "Qui était là ?" : "Qui est inscrit ?" }),
  ).toBeVisible();
  const boxes = page.locator("main label").filter({ has: page.getByRole("checkbox") });
  for (let i = 0; i < input.people; i += 1) await boxes.nth(i).click();
  await expect(page.getByText(`${String(input.people)} personnes choisies`)).toBeVisible();
  await save.click();
  await expect(page.getByRole("heading", { level: 1, name: input.name })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${LIST}/[a-z0-9]+$`));
  await expect(page.getByText(/ de 22:00 à 04:30 le lendemain$/)).toBeVisible();
  await expect(page.getByText("UL fictive", { exact: true })).toBeVisible();
}

/** The attendance of each person, one radio group per person. */
const people = (page: Page) => page.locator("main").getByRole("radiogroup");
const confirmButton = (page: Page) => page.getByRole("button", { name: /^Confirmer/ });

test.beforeEach(async ({ page }) => {
  await loginAs(page, "action");
});

test("demain : des inscrits, et aucune présence à noter", async ({ page }, info) => {
  await createMission(page, info, {
    name: missionName("Poste demain", info),
    date: day(1),
    people: 2,
  });
  await expect(page.getByText("2 inscrits", { exact: true })).toBeVisible();
  await expect(page.getByText("Présent", { exact: true })).toHaveCount(0);
  await expect(confirmButton(page)).toHaveCount(0);

  // Before the day, the role can change.
  await page
    .getByRole("button", { name: /^Rôle, / })
    .first()
    .click();
  await page.getByLabel("Rôle", { exact: true }).selectOption("Stagiaire");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Changements enregistrés.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Stagiaire", { exact: true })).toBeVisible();
});

test("hier : les personnes ajoutées sont présentes", async ({ page }, info) => {
  await createMission(page, info, {
    name: missionName("Poste hier", info),
    date: day(-1),
    people: 2,
  });
  await expect(page.getByText("2 présents", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Présent" }).first()).toBeChecked();
  await expect(page.getByText("La liste est à jour.")).toBeVisible();
});

test("aujourd'hui : confirmer, corriger, retirer, puis annuler", async ({ page }, info) => {
  test.setTimeout(90_000);
  const name = missionName("Poste du jour", info);
  await createMission(page, info, { name, date: day(0), people: 4 });
  const url = page.url();
  await expect(people(page)).toHaveCount(4);

  await expect(page.getByRole("heading", { name: "Qui est là ?" })).toBeVisible();

  // Two taps from here: one absent, then the button.
  await people(page).nth(1).getByText("Absent", { exact: true }).click();
  await expect(confirmButton(page)).toHaveText("Confirmer : 3 présents, 1 absent");
  await expectInView(confirmButton(page), page, info);
  await confirmButton(page).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("3 présents, 1 absent", { exact: true })).toBeVisible();
  await expect(people(page).nth(1).getByRole("radio", { name: "Absent" })).toBeChecked();

  // Own hours, saved twice without a reload: the second save starts from the first.
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .first()
    .click();
  const end = page.getByLabel("Fin", { exact: true });
  await expect(end).toHaveValue("04:30");
  await end.fill("22:45");
  await confirmButton(page).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();
  await end.fill("");
  await confirmButton(page).click();
  await expect(page.getByText("Donne l'heure de fin.")).toBeVisible();
  await end.fill("23:00");
  await confirmButton(page).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("PSE, 22:00 à 23:00, 1 h", { exact: true })).toBeVisible();

  // Somebody is taken off the list.
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .nth(3)
    .click();
  await page.getByRole("button", { name: /^Retirer de la liste, / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Retirer de la liste" }).click();
  await expect(page.getByText(/n'est plus sur la liste\.$/)).toBeVisible();
  await expect(people(page)).toHaveCount(3);
  await expect(page.getByText("2 présents, 1 absent", { exact: true })).toBeVisible();

  // No serious accessibility problem and no sideways scroll on the five pages.
  for (const path of [LIST, `${LIST}/nouvelle`, url, `${url}/modifier`, `${url}/inscrire`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(sectionNav(page).locator('[aria-current="page"]')).toHaveText("Missions");
    await expectNoHorizontalScroll(page);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(blocking.map((v) => `${path} ${v.id}`)).toEqual([]);
  }

  await page.goto(url);
  await page.getByRole("button", { name: "Annuler la mission" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Annuler la mission" }).click();
  await expect(dialog.getByText("Le motif est obligatoire.")).toBeVisible();
  await dialog.getByLabel(/Motif/).fill("Tournoi reporté (fictif)");
  await dialog.getByRole("button", { name: "Annuler la mission" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Annulée", { exact: true })).toBeVisible();
  await expect(page.getByText("Tournoi reporté (fictif)")).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Modifier" })).toHaveCount(0);

  // Read-only: the edit page sends back to the mission. In the list, a word says it.
  await page.goto(`${url}/modifier`);
  await expect(page).toHaveURL(url);
  await page.goto(LIST);
  await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText("Annulée");
});

test("le rôle se choisit parmi ce que la personne peut faire", async ({ page }) => {
  await page.goto(`${LIST}/seed_ms_past_reseau`);
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .first()
    .click();
  const role = page.getByLabel("Rôle", { exact: true });
  const options = role.locator("option");
  await expect(options.nth(0)).toHaveText("Bénévole");
  await expect(options.nth(1)).toHaveText("Stagiaire");
  const precise = (await options.nth(2).textContent()) ?? "";
  const row = page
    .getByRole("group", { name: "Personnes sur la liste" })
    .getByRole("listitem")
    .first();
  await role.selectOption(precise);
  await expect(row.locator("p").filter({ hasText: precise })).toBeVisible();
  await expect(confirmButton(page)).toBeVisible();
  await expectNoSeriousViolation(page);
});

test("qui a son PSE est noté PSE d'office, et se change à la main", async ({ page }, info) => {
  await createMission(page, info, {
    name: missionName("Réseau PSE", info),
    date: day(1),
    people: 3,
  });
  const row = page
    .getByRole("group", { name: "Personnes sur la liste" })
    .getByRole("listitem")
    .filter({ has: page.getByText("PSE", { exact: true }) })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^Rôle, / }).click();
  const role = page.getByLabel("Rôle", { exact: true });
  await expect(role.locator("option:checked")).toHaveText("PSE");
  await role.selectOption("Bénévole");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Changements enregistrés.")).toBeVisible();
});

test("des heures loin de la mission, et deux personnes qui la modifient", async ({
  page,
}, info) => {
  const name = missionName("Poste à deux", info);
  await createMission(page, info, { name, date: day(-1), people: 2 });
  const url = page.url();
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .first()
    .click();
  await page.getByLabel("Fin", { exact: true }).fill("20:00");
  await confirmButton(page).click();
  await expect(page.getByText(/ : 22:00 à 20:00 le lendemain, 22 h\./)).toBeVisible();
  await expectNoSeriousViolation(page);
  await page.getByRole("button", { name: "Enregistrer quand même" }).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();

  const saveChanges = (on: Page) =>
    on.getByRole("button", { name: "Enregistrer les changements" }).click();
  await page.goto(`${url}/modifier`);
  const second = await page.context().newPage();
  await second.goto(`${url}/modifier`);
  await second.getByLabel(/^Fin/).fill("05:00");
  await saveChanges(second);
  await expect(second).toHaveURL(url);
  await second.close();

  await page.getByLabel(/^Lieu/).fill("Salle (fictive)");
  await saveChanges(page);
  await expect(page.getByText(/ a changé cette mission pendant ce temps\./)).toBeVisible();
  await expect(page.getByText("Heures : 22:00 à 05:00 le lendemain")).toBeVisible();
  await expect(page.getByLabel(/^Fin/)).toHaveValue("05:00");
  await expect(page.getByLabel(/^Lieu/)).toHaveValue("Salle (fictive)");
  await expectNoSeriousViolation(page);
  await expectNoHorizontalScroll(page);
  await saveChanges(page);
  await expect(page).toHaveURL(url);
  await expect(page.getByText("7 h", { exact: true })).toBeVisible();
});

test("changer les heures, et retrouver la mission par son filtre", async ({ page }, info) => {
  const name = missionName("Poste filtré", info);
  await createMission(page, info, { name, date: day(-1), people: 2 });
  const url = page.url();
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .first()
    .click();
  await page.getByLabel("Fin", { exact: true }).fill("23:00");
  await confirmButton(page).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();

  await page.goto(`${url}/modifier`);
  await page.getByLabel(/^Fin/).fill("22:00");
  await expect(page.getByText("La fin est à la même heure que le début.")).toBeVisible();
  await page.getByRole("button", { name: "Enregistrer les changements" }).click();
  await expect(page.getByText("Certaines valeurs sont invalides.")).toBeVisible();
  await page.getByLabel(/^Fin/).fill("02:00");
  await expect(page.getByText(/^1 personne a ses propres heures\./)).toBeVisible();
  await page.getByRole("radiogroup", { name: "Pour" }).getByText("DT78", { exact: true }).click();
  await page.getByRole("button", { name: "Enregistrer les changements" }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByText("4 h", { exact: true })).toBeVisible();
  await expect(page.getByText("PSE, 22:00 à 23:00, 1 h", { exact: true })).toBeVisible();

  await page.goto(LIST);
  const row = page.getByRole("listitem").filter({ hasText: name });
  const filters = page.getByRole("navigation", { name: "Pour" });
  await filters.getByRole("link", { name: "DT78" }).click();
  await expect(page).toHaveURL(/pour=dt78/);
  await expect(row).toContainText("DT78");
  await filters.getByRole("link", { name: "UL Versailles" }).click();
  await expect(page).toHaveURL(/pour=ul$/);
  await expect(row).toHaveCount(0);
});

test("deux responsables à la fois : rien n'est écrasé en silence", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await createMission(page, info, {
    name: missionName("Poste partagé", info),
    date: day(0),
    people: 2,
  });
  const context = await browser.newContext({ ...(baseURL && { baseURL }) });
  const other = await context.newPage();
  await loginAs(other, "laser");
  await other.goto(page.url());
  await people(other).first().getByText("Absent", { exact: true }).click();
  await other.getByRole("button", { name: "Confirmer : 1 présent, 1 absent" }).click();
  await expect(other.getByText("Présences enregistrées.")).toBeVisible();
  await context.close();

  await page.getByRole("button", { name: "Confirmer : 2 présents" }).click();
  await expect(page.getByText("La liste a changé. Recharge la page.")).toBeVisible();
  await page.getByRole("button", { name: "Recharger" }).click();
  await expect(people(page).first().getByRole("radio", { name: "Absent" })).toBeChecked();
  await expect(page.getByText("La liste est à jour.")).toBeVisible();
});

test("les choix restent en revenant sur la page, et sans réseau", async ({
  page,
  context,
}, info) => {
  await createMission(page, info, {
    name: missionName("Poste sans réseau", info),
    date: day(0),
    people: 2,
  });
  const url = page.url();
  // On a phone, the tab of the page is in view on load, and the page did not move.
  // Opened anew: a reload keeps the position left by the long form.
  await page.goto("about:blank");
  await page.goto(url);
  const tab = sectionNav(page).locator('[aria-current="page"]');
  await expect(tab).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // By row: the options, once open, hold a second group of radios.
  const second = page
    .getByRole("group", { name: "Personnes sur la liste" })
    .getByRole("listitem")
    .nth(1)
    .getByRole("radio", { name: "Absent" });
  await people(page).nth(1).getByText("Absent", { exact: true }).click();
  await page.getByRole("link", { name: "Ajouter des personnes" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ajouter des personnes");
  await page.getByRole("link", { name: "Mission", exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(second).toBeChecked();
  await expect(
    page.getByText("La liste est à jour. Vérifie tes choix avant de confirmer."),
  ).toBeVisible();

  // Enter in a field saves nothing.
  await page
    .getByRole("button", { name: /^Heures ou rôle, / })
    .first()
    .click();
  const end = page.getByLabel("Fin", { exact: true });
  await end.fill("23:00");
  await end.press("Enter");
  await expect(confirmButton(page)).toBeEnabled();
  await expect(page.getByText("Présences enregistrées.")).toHaveCount(0);

  await context.setOffline(true);
  await confirmButton(page).click();
  await expect(
    page.getByText("Connexion perdue. On ne sait pas si c'est enregistré. Réessaie."),
  ).toBeVisible();
  await expect(second).toBeChecked();
  await expect(end).toHaveValue("23:00");
  await expectInView(confirmButton(page), page, info);
  await context.setOffline(false);
  await confirmButton(page).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("1 présent, 1 absent", { exact: true })).toBeVisible();
  await expect(page.getByText("PSE, 22:00 à 23:00, 1 h", { exact: true })).toBeVisible();

  // Signing out forgets the choices: the next person on this phone does not find them.
  await people(page).first().getByText("Absent", { exact: true }).click();
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await page.getByRole("menuitem", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/connexion$/);
  await page.getByRole("button", { name: /laser@/ }).click();
  await page.waitForURL((to) => !to.pathname.startsWith("/connexion"));
  // Through the links: a new address would empty the memory of the page anyway.
  await mainNav(page, info)
    .getByRole("link", { name: /Bénévoles/ })
    .click();
  await sectionNav(page).getByRole("link", { name: "Missions" }).click();
  await page
    .getByRole("link", { name: missionName("Poste sans réseau", info), exact: true })
    .click();
  await expect(page).toHaveURL(url);
  await expect(people(page).first().getByRole("radio", { name: "Présent" })).toBeChecked();
});
