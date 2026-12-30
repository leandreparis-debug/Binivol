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
 * Screenshots of docs/captures/: `<écran>-<largeur>.png`, 1440 px for the
 * responsables, 390 px for a phone. Only the ones a document or a guide shows
 * (`captures.test.ts`). Fictitious data only, the « Données fictives » banner is
 * visible on every staff screen.
 */

const DIR = "docs/captures";
const HEIGHTS = { 1440: 900, 390: 844 } as const;
type Width = keyof typeof HEIGHTS;

/** One image per width asked, the computer alone by default. */
async function shoot(
  page: Page,
  name: string,
  { widths = [1440], prepare }: { widths?: Width[]; prepare?: () => Promise<void> } = {},
) {
  const original = page.viewportSize() ?? { width: 1440, height: 900 };
  // A touch pointer on the phone: « Appeler » and « Écrire » (`pointer-coarse:`).
  const emulation = await page.context().newCDPSession(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: HEIGHTS[width] });
    await emulation.send(
      "Emulation.setTouchEmulationEnabled",
      width === 390 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    );
    if (prepare) await prepare();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${DIR}/${name}-${String(width)}.png` });
  }
  await emulation.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await emulation.detach();
  await page.setViewportSize(original);
}

/** The same, with the block `id` of a person page at the top, or in the middle. */
const shootAt = (page: Page, name: string, id: string, block: ScrollLogicalPosition = "start") =>
  shoot(page, name, {
    prepare: async () => {
      await page.locator(`#${id}`).evaluate((element, at) => {
        element.scrollIntoView({ block: at });
      }, block);
    },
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

test("Responsables", async ({ browser }) => {
  const topaze = await as(browser, "topaze");
  await shoot(topaze, "accueil-topaze", { widths: [1440, 390] });
  for (const [url, name] of [
    ["/chiffres", "chiffres"],
    ["/chiffres/activite", "chiffres-activite"],
    ["/benevoles?avec=PSE&sans=ECG", "annuaire-filtres"],
    ["/benevoles/suivi", "suivi-liste"],
    ["/benevoles/competences", "competences"],
    ["/benevoles/competences?vue=tableau&categorie=TRONC_COMMUN", "competences-tableau"],
    ["/formations", "formations"],
    ["/formations/a-inscrire", "formations-a-inscrire"],
    ["/formations/sessions/seed_session_pse", "formations-date"],
    ["/parcours/candidats", "candidats"],
    ["/parcours/stagiaires", "stagiaires"],
  ] as const) {
    await visit(topaze, url);
    await shoot(topaze, name);
  }
  await visit(topaze, "/benevoles?statut=ACTIVE");
  const href =
    (await topaze.locator('a[href^="/benevoles/P-"]').first().getAttribute("href")) ?? "";
  await visit(topaze, `${href.split("?")[0] ?? ""}?onglet=formations`);
  await shoot(topaze, "fiche-formations");

  for (const key of ["action", "laser", "format", "format-gp", "diamant"]) {
    await shoot(await as(browser, key), `accueil-${key}`);
  }
});

test("Dossier", async ({ browser }) => {
  const phone = { widths: [390 as const] };
  const anonymous = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  await anonymous.goto("/dossier/lien-invalide");
  await shoot(anonymous, "dossier-lien-invalide", phone);

  // -- The candidate's online dossier --------------------------------------------------
  const diamant = await as(browser, "diamant");
  const who = fictitious("Capture");
  const ref = await createCandidate(diamant, who);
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
  await shoot(candidate, "dossier-accueil", phone);
  await next(candidate, "Ton identité");
  await shoot(candidate, "dossier-identite", phone);
  await candidate.getByRole("button", { name: "Continuer" }).click();
  await shoot(candidate, "dossier-identite-erreurs", { ...phone, prepare: toTop });
  await candidate.goto("/dossier");
  await fillAdultSteps(candidate, "1995-04-12");
  await shoot(candidate, "dossier-profil", { ...phone, prepare: toTop });
  await next(candidate, "Relis ton dossier");
  await shoot(candidate, "dossier-relecture", phone);
  await sendDossier(candidate);

  await visit(diamant, `/benevoles/${ref}?onglet=dossier&voir=arrivee`);
  await shootAt(diamant, "dossier-bloc", "arrivee");
  await visit(diamant, `/benevoles/${ref}/dossier`);
  await diamant.getByRole("button", { name: "Afficher le dossier" }).click();
  await expect(diamant.getByRole("button", { name: /^Reporter dans la fiche/ })).toBeVisible();
  await shoot(diamant, "dossier-revue", { widths: [1440, 390] });

  // Signature with the typed name, then the confirmation (no code: ADR-072).
  await candidate.getByRole("button", { name: "Commencer la signature" }).click();
  await candidate.getByRole("button", { name: "Écrire mon nom à la place" }).click();
  await candidate.locator("#signature-typed").fill(`${who.firstName} ${who.lastName}`);
  await shoot(candidate, "signature-clavier", phone);
  await candidate.getByTestId("signature-validate").click();
  await expect(candidate.getByTestId("signing-title")).toHaveText("Confirmation");
  await shoot(candidate, "signature-confirmation", phone);
  await candidate.getByRole("button", { name: "Signer", exact: true }).click();
  await expect(candidate.getByTestId("dossier-step-title")).toHaveText("Le dossier est signé");
  await shoot(candidate, "signature-signe", phone);

  // The responsible countersigns (typed name).
  await visit(diamant, `/benevoles/${ref}?onglet=dossier&voir=arrivee`);
  await shootAt(diamant, "signature-bloc-acontresigner", "dossier-signature-title", "center");
  await diamant.getByRole("link", { name: "Contresigner" }).click();
  await expect(diamant.getByRole("heading", { level: 1 })).toContainText("Contresigner");
  await shoot(diamant, "contresignature");
  await diamant.getByRole("button", { name: "Écrire mon nom à la place" }).click();
  await diamant.locator("#signature-typed").fill("Maé Démo");
  await diamant.getByTestId("signature-validate").click();
  await expect(diamant.getByTestId("countersign-done")).toBeVisible({ timeout: 60_000 });
  await shoot(diamant, "contresignature-faite");
  await visit(diamant, `/benevoles/${ref}?onglet=dossier&voir=documents`);
  await shootAt(diamant, "signature-documents", "documents");

  // On site: the mode not opened yet, then the parent's turn of the seed (P-00062).
  await visit(diamant, "/benevoles/P-00058/dossier/sur-place");
  await shoot(diamant, "dossier-sur-place", phone);
  await visit(diamant, "/benevoles/P-00062?onglet=dossier&voir=arrivee");
  await shootAt(diamant, "signature-bloc-parent", "dossier-signature-title", "center");
  await visit(diamant, "/benevoles/P-00062/dossier/sur-place");
  await shoot(diamant, "signature-parent", phone);
});
