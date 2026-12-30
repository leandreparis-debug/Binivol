import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  createCandidate,
  fictitious,
  fillAdultSteps,
  next,
  sendDossier,
} from "../../e2e/dossierFlow";
import { loginAs } from "../../e2e/helpers";

/*
 * Screenshots of docs/captures/, each at 1440, 834
 * and 390 px: `<écran>-<largeur>.png`. Fictitious data only, the « Données
 * fictives » banner is visible on every staff screen.
 */

const DIR = "docs/captures";
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 834, height: 1112 },
  { width: 390, height: 844 },
];

async function shoot(page: Page, name: string, prepare?: () => Promise<void>) {
  const original = page.viewportSize() ?? { width: 1440, height: 900 };
  // A touch pointer on the phone: « Appeler » and « Écrire » (`pointer-coarse:`).
  const emulation = await page.context().newCDPSession(page);
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await emulation.send(
      "Emulation.setTouchEmulationEnabled",
      size.width === 390 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    );
    if (prepare) await prepare();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${DIR}/${name}-${String(size.width)}.png` });
  }
  await emulation.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await emulation.detach();
  await page.setViewportSize(original);
}

/** The same, each time with the block `id` of a person page at the top. */
const shootAt = (page: Page, name: string, id: string) =>
  shoot(page, name, async () => {
    await page.locator(`#${id}`).evaluate((block) => {
      block.scrollIntoView();
    });
  });

async function as(browser: Browser, key: string): Promise<Page> {
  const context = await browser.newContext({
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await loginAs(page, key);
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  return page;
}

async function visit(page: Page, url: string) {
  await page.goto(url);
  // `includeHidden`: an open panel hides the page behind it from assistive technology.
  await expect(page.getByRole("heading", { level: 1, includeHidden: true }).first()).toBeVisible();
}

test("captures", async ({ browser }) => {
  // -- Signed out ------------------------------------------------------------------
  const anonymous = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  await anonymous.goto("/connexion");
  await shoot(anonymous, "connexion");
  await anonymous.goto("/connexion?error=AccessDenied");
  await shoot(anonymous, "connexion-erreur");
  await anonymous.goto("/confidentialite");
  await shoot(anonymous, "confidentialite");
  await anonymous.goto("/dossier/lien-invalide");
  await shoot(anonymous, "dossier-lien-invalide");

  // -- TOPAZE ----------------------------------------------------------------------
  const topaze = await as(browser, "topaze");
  await shoot(topaze, "accueil");
  await shoot(topaze, "accueil-topaze");
  for (const [url, name] of [
    ["/chiffres", "chiffres"],
    ["/chiffres/activite", "chiffres-activite"],
    ["/benevoles", "annuaire"],
    ["/benevoles?avec=PSE&sans=ECG", "annuaire-filtres"],
    ["/benevoles/suivi", "suivi-liste"],
    ["/benevoles/suivi?voir=relancer", "suivi-relancer"],
    ["/benevoles/competences", "competences"],
    ["/alertes", "alertes"],
    ["/rappels", "rappels"],
    ["/admin", "admin"],
    ["/admin/reglages", "reglages"],
    ["/admin/parametres", "parametres"],
    ["/admin/journaux", "journaux"],
    ["/admin/purge", "purge"],
    ["/admin/exports", "exports"],
    ["/admin/comptes", "admin-comptes"],
    ["/aide", "aide"],
    ["/benevoles?indicateur=BENURS", "annuaire-indicateur"],
    ["/a-faire", "a-faire"],
    ["/a-faire/confiees", "a-faire-confiees"],
    ["/a-faire/projets", "a-faire-projets"],
    ["/a-faire/projets/seed_tp_forum", "a-faire-projet"],
    ["/a-faire?tache=seed_todo_shared", "a-faire-panneau"],
    ["/benevoles/missions", "missions"],
    ["/benevoles/missions/nouvelle", "mission-nouvelle"],
    ["/benevoles/missions/seed_ms_to_confirm", "mission-presences"],
    ["/moi", "moi"],
    ["/design", "design"],
  ] as const) {
    await visit(topaze, url);
    await shoot(topaze, name);
  }
  await visit(topaze, "/benevoles?statut=ACTIVE");
  const href =
    (await topaze.locator('a[href^="/benevoles/P-"]').first().getAttribute("href")) ?? "";
  const person = href.split("?")[0] ?? "";
  for (const [tab, name] of [
    ["", "fiche"],
    ["?onglet=formations", "fiche-formations"],
    ["?onglet=activite", "fiche-activite"],
    ["?onglet=activite#suivi", "fiche-suivi"],
    ["?onglet=dossier", "fiche-dossier"],
    ["?onglet=dossier&voir=historique#historique", "fiche-historique"],
  ] as const) {
    await visit(topaze, `${person}${tab}`);
    const block = tab.split("#")[1];
    await (block ? shootAt(topaze, name, block) : shoot(topaze, name));
  }
  await visit(topaze, person);
  await shoot(topaze, "depart", async () => {
    await topaze.keyboard.press("Escape");
    await topaze.getByRole("button", { name: "Toutes les actions" }).click();
    await topaze.getByRole("dialog").getByRole("button", { name: "Changer le statut" }).click();
    await topaze.getByRole("dialog").locator("#status-choice").selectOption("LEFT");
  });
  await topaze.keyboard.press("Escape");
  await visit(topaze, "/");
  await shoot(topaze, "cloche", async () => {
    await topaze.keyboard.press("Escape");
    await topaze.getByTestId("bell").click();
    await expect(topaze.getByRole("menu")).toBeVisible();
  });
  await topaze.keyboard.press("Escape");

  // -- Other functions ----------------------------------------------------------------
  for (const key of ["action", "laser", "format", "format-gp", "diamant"]) {
    const page = await as(browser, key);
    await shoot(page, `accueil-${key}`);
    if (key === "format") {
      for (const [url, name] of [
        ["/formations", "formations"],
        ["/formations/a-inscrire", "formations-a-inscrire"],
        ["/formations/sessions/seed_session_pse", "formations-date"],
        ["/benevoles/competences?vue=tableau&categorie=TRONC_COMMUN", "matrice"],
      ] as const) {
        await visit(page, url);
        await shoot(page, name);
      }
    }
  }

  // -- The candidate's online dossier --------------------------------------------------
  const diamant = await as(browser, "diamant");
  const who = fictitious("Capture");
  const ref = await createCandidate(diamant, who);
  await shootAt(diamant, "fiche-integration", "arrivee");
  await diamant.getByRole("button", { name: /Créer un (nouveau )?lien/ }).click();
  const dialog = diamant.getByRole("dialog");
  await dialog.getByRole("button", { name: "Créer le lien" }).click();
  const url = await dialog.locator("#dossier-link-url").inputValue();
  await shoot(diamant, "dossier-lien");
  await diamant.keyboard.press("Escape");

  const candidateContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    reducedMotion: "reduce",
  });
  const candidate = await candidateContext.newPage();
  const toTop = () =>
    candidate.evaluate(() => {
      window.scrollTo(0, 0);
    });
  await candidate.goto(url);
  await expect(candidate.getByTestId("dossier-step-title")).toBeVisible();
  await shoot(candidate, "dossier-accueil");
  await next(candidate, "Ton identité");
  await shoot(candidate, "dossier-identite");
  await candidate.getByRole("button", { name: "Continuer" }).click();
  await shoot(candidate, "dossier-identite-erreurs", toTop);
  await candidate.goto("/dossier");
  await fillAdultSteps(candidate, "1995-04-12");
  await shoot(candidate, "dossier-profil", toTop);
  await next(candidate, "Relis ton dossier");
  await shoot(candidate, "dossier-relecture");
  await sendDossier(candidate);
  await shoot(candidate, "signature-documents");

  await visit(diamant, `/benevoles/${ref}?onglet=dossier&voir=arrivee`);
  await shootAt(diamant, "dossier-bloc", "arrivee");
  await visit(diamant, `/benevoles/${ref}/dossier`);
  await shoot(diamant, "dossier-revue");

  // Signature with the typed name, then the confirmation (no code: ADR-072).
  await candidate.getByRole("button", { name: "Commencer la signature" }).click();
  await candidate.getByRole("button", { name: "Écrire mon nom à la place" }).click();
  await candidate.locator("#signature-typed").fill(`${who.firstName} ${who.lastName}`);
  await shoot(candidate, "signature-clavier");
  await candidate.getByTestId("signature-validate").click();
  await expect(candidate.getByTestId("signing-title")).toHaveText("Confirmation");
  await shoot(candidate, "signature-confirmation");
  await candidate.getByRole("button", { name: "Signer", exact: true }).click();
  await expect(candidate.getByTestId("dossier-step-title")).toHaveText("Le dossier est signé");
  await shoot(candidate, "signature-signe");

  // The responsible countersigns (typed name).
  await visit(diamant, `/benevoles/${ref}?onglet=dossier&voir=arrivee`);
  await shootAt(diamant, "signature-bloc-acontresigner", "arrivee");
  await diamant.getByRole("link", { name: "Contresigner" }).click();
  await expect(diamant.getByRole("heading", { level: 1 })).toContainText("Contresigner");
  await shoot(diamant, "contresignature");
  await diamant.getByRole("button", { name: "Écrire mon nom à la place" }).click();
  await diamant.locator("#signature-typed").fill("Maé Démo");
  await diamant.getByTestId("signature-validate").click();
  await expect(diamant.getByTestId("countersign-done")).toBeVisible({ timeout: 60_000 });
  await shoot(diamant, "contresignature-faite");

  // On site: the mode not opened yet, then the parent's turn of the seed (P-00062).
  await visit(diamant, "/benevoles/P-00058/dossier/sur-place");
  await shoot(diamant, "dossier-sur-place");
  await visit(diamant, "/benevoles/P-00062?onglet=dossier&voir=arrivee");
  await shootAt(diamant, "signature-bloc-parent", "arrivee");
  await visit(diamant, "/benevoles/P-00062/dossier/sur-place");
  await shoot(diamant, "signature-parent");
});

/** Alone: `pnpm captures -g Parcours`. */
test("Parcours", async ({ browser }) => {
  const page = await as(browser, "diamant");
  await visit(page, "/parcours/candidats");
  await shoot(page, "candidats");
  await visit(page, "/parcours/candidats?gaia=1");
  await shoot(page, "candidats-gaia");
  // The candidate at « Création Gaia » of the seed: the Gaia block.
  const gaiaHref = await page.locator('main a[href^="/benevoles/P-"]').first().getAttribute("href");
  await visit(page, `${(gaiaHref ?? "").split("?")[0] ?? ""}?onglet=dossier&voir=arrivee`);
  await shootAt(page, "gaia-fiche", "arrivee");
  await visit(page, "/parcours/stagiaires");
  await shoot(page, "stagiaires");
  // The trainee whose PSE registration is to check.
  const track = await page
    .getByRole("row")
    .filter({ hasText: "à vérifier" })
    .getByRole("rowheader")
    .getByRole("link")
    .getAttribute("href");
  await visit(page, track ?? "");
  await shoot(page, "stagiaire");
  await visit(page, `${track ?? ""}?onglet=journal`);
  await shoot(page, "stagiaire-journal");
});
