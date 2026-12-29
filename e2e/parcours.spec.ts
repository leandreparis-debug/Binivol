import { expect, test, type Page } from "@playwright/test";
import { formatDate, toParisDay } from "../src/lib/dates";
import { isoDay } from "../src/lib/todos";
import { createCandidate, expectNoSeriousViolation, fictitious } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs, openAction } from "./helpers";

/*
 * Lot 6, the whole way on one person: candidate, NIVOL, trainee, PSE. At
 * 390 px and on a computer; each project creates its person and its dates.
 */

/** Paris day, `offset` days from today. */
const day = (offset: number) => new Date(toParisDay().getTime() + offset * 86_400_000);
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function move(page: Page, button: string) {
  await page.getByRole("button", { name: button }).click();
  const dialog = page.getByRole("dialog", { name: button });
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toBeHidden();
}

/** Fills the open window of a registration with another day, and sends it. */
async function registerOn(page: Page, title: string, on: Date) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByLabel("Date", { exact: true }).selectOption({ label: "Une autre date" });
  await dialog.getByLabel(/^Jour/).fill(isoDay(on));
  await dialog.getByRole("button", { name: "Inscrire", exact: true }).click();
  return dialog;
}

/** « Enregistrer quand même », when there is a reason to warn. */
async function closed(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: title });
  const accept = dialog.getByRole("button", { name: "Enregistrer quand même" });
  await expect(async () => {
    if (await accept.isVisible()) await accept.click();
    await expect(dialog).toBeHidden({ timeout: 1000 });
  }).toPass();
}

async function setGear(page: Page, button: RegExp, save: "Enregistrer" | "Effacer la date") {
  await region(page, "Terrain").getByRole("button", { name: button }).click();
  const gear = page.getByRole("dialog", { name: "Découverte du matériel" });
  if (save === "Enregistrer") await gear.getByRole("radio", { name: "Faite" }).check();
  await gear.getByRole("button", { name: save }).click();
  await expect(gear).toBeHidden();
}

/** From the first contact to the NIVOL. */
async function finishArrival(page: Page, ref: string, lastName: string) {
  await page.goto(`/benevoles/${ref}?onglet=dossier&voir=arrivee`);
  await move(page, "Passer à « Engagement confirmé »");
  await move(page, "Passer à « Dossier »");
  await move(page, "Passer à « Création Gaia »");
  await page.getByRole("button", { name: "Finaliser l'intégration" }).click();
  const finalize = page.getByRole("dialog", { name: "Finaliser l'intégration" });
  await finalize.getByLabel("NIVOL").fill(`00097${lastName.slice(-6)}E`);
  await finalize.getByRole("button", { name: "Finaliser" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Intégration finalisée/ })).toBeVisible();
}

test("candidat, NIVOL, stagiaire, puis PSE", async ({ page, context }, info) => {
  test.setTimeout(180_000);
  const mobile = isMobileProject(info);
  // Dates of its own: cancelling one touches nobody else.
  const own = mobile ? 1 : 0;
  const who = fictitious("Parcours");
  const name = `${who.firstName} ${who.lastName}`;
  await loginAs(page);

  const ref = await createCandidate(page, who);
  const track = `/parcours/stagiaires/${ref}`;
  await test.step("un candidat n'est pas encore stagiaire", async () => {
    await page.goto(track);
    await expect(page).toHaveURL(new RegExp(`/benevoles/${ref}`));
    await finishArrival(page, ref, who.lastName);
  });

  await test.step("le NIVOL ouvre son parcours, l'annuaire et la fiche y mènent", async () => {
    await page.goto(`/benevoles?q=${who.lastName}`);
    await page.getByRole("button", { name: "Stagiaires 1", exact: true }).click();
    await expect(page).toHaveURL(/raccourci=stagiaires/);
    await expect(page.getByText("1 bénévole", { exact: true }).first()).toBeVisible();
    await page.goto(`/benevoles/${ref}`);
    await expectNoSeriousViolation(page);
    await region(page, "Tronc commun").getByRole("link", { name: "Voir son parcours" }).click();
    await expect(page).toHaveURL(new RegExp(`${track}$`));
    await expect(region(page, "PSE")).toContainText("Encore à régler : CRB,");
    await expectNoHorizontalScroll(page);
  });

  const tcas = day(12 + own * 10);
  await test.step("quatre modules datés", async () => {
    const core = region(page, "Tronc commun");
    for (const [code, on] of [
      ["CRB", day(9 + own * 10)],
      ["GQS", day(10 + own * 10)],
      ["TCAU", day(11 + own * 10)],
      ["TCAS", tcas],
    ] as const) {
      await core.getByRole("button", { name: `Inscrire en ${code}, ${name}` }).click();
      await registerOn(page, `Inscrire en ${code}`, on);
      await closed(page, `Inscrire en ${code}`);
      await expect(core.getByRole("button", { name: `Valider ${code}, ${name}` })).toBeVisible();
    }
  });

  await test.step("matériel, puis poste avec présence", async () => {
    await expect(page.getByText("Après la découverte du matériel")).toBeVisible();
    await setGear(page, /^Fixer une date/, "Enregistrer");
    await region(page, "Terrain")
      .getByRole("button", { name: /^Choisir un poste/ })
      .click();
    await page.getByRole("dialog").getByRole("link", { name: "Une autre date" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Nouvelle mission" })).toBeVisible();
    await page
      .getByRole("textbox", { name: "Nom", exact: true })
      .fill(`Poste du parcours (essai ${mobile ? "téléphone" : "ordinateur"})`);
    await page.getByLabel(/^Date/).fill(isoDay(day(0)));
    await page.getByLabel(/^Durée/).fill("4 h");
    await page.getByRole("button", { name: "Enregistrer la mission" }).click();
    await page.getByRole("button", { name: /^Confirmer/ }).click();
    await expect(page.getByText("Présences enregistrées.")).toBeVisible();
    await page.goto(track);
    await expect(region(page, "PSE")).toContainText("Les deux parcours sont en ordre.");
  });

  const pse = `Inscrire au PSE`;
  const pseDay = day(50 + own);
  await test.step("le serveur refuse le PSE si une étape manque de nouveau", async () => {
    await page.getByRole("button", { name: `${pse}, ${name}` }).click();
    // Meanwhile, somebody else takes the gear back.
    const other = await context.newPage();
    await other.goto(track);
    await setGear(other, /^Corriger/, "Effacer la date");
    const dialog = await registerOn(page, pse, pseDay);
    await expect(
      dialog.getByText(`${name} ne peut pas encore s'inscrire au PSE. Il manque : matériel.`),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Enregistrer quand même" })).toHaveCount(0);
    await expectNoSeriousViolation(page);
    await page.goto(track);
    await expect(region(page, "PSE")).toContainText("Encore à régler : matériel.");
    await setGear(other, /^Fixer une date/, "Enregistrer");
    await other.close();
  });

  await test.step("inscription au PSE", async () => {
    await page.goto(track);
    await page.getByRole("button", { name: `${pse}, ${name}` }).click();
    await registerOn(page, pse, pseDay);
    await closed(page, pse);
    await expect(region(page, "PSE")).toContainText("Inscription prise pour le ");
  });

  const toCheck = "Inscription au PSE à vérifier. Il manque : TCAS.";
  await test.step("un module annulé ensuite : l'inscription reste, à vérifier", async () => {
    await page.goto("/formations");
    await region(page, "Dates à venir")
      .getByRole("listitem")
      .filter({ hasText: name })
      .filter({ hasText: formatDate(tcas) })
      .getByRole("link", { name: /^TCAS — / })
      .click();
    await page.getByRole("button", { name: "Annuler cette date" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Motif/).fill("Salle prise (fictif)");
    await dialog.getByRole("button", { name: "Annuler cette date" }).click();
    await expect(
      page.getByText("1 personne est inscrite au PSE : vérifie son parcours."),
    ).toBeVisible();

    await page.goto(track);
    await expect(region(page, "PSE")).toContainText(toCheck);
    await page.goto("/parcours/stagiaires?etape=pse");
    await expect(page.getByRole("row").filter({ hasText: name })).toContainText("à vérifier");
    await page.goto(`/benevoles/${ref}`);
    await expect(region(page, "À traiter").getByText(toCheck)).toHaveCount(1);
    await expect(
      region(page, "À traiter").getByRole("button", { name: "Inscrire en TCAS" }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  });

  await test.step("PSE obtenu : il quitte la liste", async () => {
    await page.goto(track);
    await region(page, "PSE")
      .getByRole("button", { name: `Valider PSE, ${name}` })
      .click();
    const dialog = page.getByRole("dialog", { name: "Valider la formation" });
    await dialog.getByText("Obtenue", { exact: true }).click();
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page).toHaveURL(new RegExp(`/benevoles/${ref}$`));
    await expect(page.getByRole("link", { name: "Voir son parcours" })).toHaveCount(0);
    await page.goto("/parcours/stagiaires");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
  });
});

test("ne vise pas le PSE, puis suivre de nouveau", async ({ page }) => {
  test.setTimeout(90_000);
  // Its own person: the seed has only one volunteer to follow, for two screen sizes.
  const who = fictitious("Suivi");
  await loginAs(page);
  const ref = await createCandidate(page, who);
  await finishArrival(page, ref, who.lastName);
  const track = `/parcours/stagiaires/${ref}`;

  await page.goto(track);
  await page.getByRole("button", { name: "Ne vise pas le PSE" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Arrêter le parcours" }).click();
  await expect(page).toHaveURL(new RegExp(`/benevoles/${ref}$`));

  await openAction(page, "Suivre jusqu'au PSE");
  const dialog = page.getByRole("dialog", { name: "Suivre jusqu'au PSE" });
  await expect(dialog).toBeVisible();
  await expectNoSeriousViolation(page);
  await dialog.getByRole("button", { name: "Suivre", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${track}$`));
  await expect(page.getByRole("button", { name: "Ne vise pas le PSE" })).toBeVisible();
});

test("les anciennes adresses gardent leurs filtres", async ({ page }) => {
  await loginAs(page);
  for (const [old, url] of [
    ["/parcours", "/parcours/candidats"],
    ["/candidats", "/parcours/candidats"],
    ["/candidats?gaia=1&responsable=moi", "/parcours/candidats?gaia=1&responsable=moi"],
    ["/candidats?relance=1", "/parcours/candidats?retard=1"],
    ["/candidats/suivi?responsable=moi", "/benevoles/suivi?responsable=moi"],
  ] as const) {
    await page.goto(old);
    expect(new URL(page.url()).pathname + new URL(page.url()).search, old).toBe(url);
  }
  // « Situation » has the shortcut too.
  await page.goto("/benevoles");
  await page.getByRole("button", { name: /^Filtres/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stagiaire", exact: true }).click();
  await expect(page).toHaveURL(/raccourci=stagiaires/);
  await expectNoSeriousViolation(page);
  await page.reload();
  const shortcut = page.getByRole("button", { name: /^Stagiaires \d+$/ });
  await expect(shortcut).toHaveAttribute("aria-pressed", "true");
  await expect(shortcut).toBeInViewport({ ratio: 1 });
});
