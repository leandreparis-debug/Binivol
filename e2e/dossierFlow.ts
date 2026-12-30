import AxeBuilder from "@axe-core/playwright";
import { expect, type Browser, type Page } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

/*
 * Shared steps of the online dossier tests: candidate, link, the phone, the form, the signature.
 */

export async function expectNoSeriousViolation(page: Page) {
  // Next streams the metadata after the content: wait for the title.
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

export function fictitious(tag: string) {
  const n = `${String(Date.now()).slice(-7)}${String(Math.floor(Math.random() * 90 + 10))}`;
  return {
    firstName: `Dossier${tag}`,
    lastName: `Fictif${n}`,
    email: `e2e.dossier.${tag.toLowerCase()}.${n}@exemple.test`,
  };
}

/** DIAMANT creates a candidate and returns the ref of the page. */
export async function createCandidate(
  page: Page,
  who: ReturnType<typeof fictitious>,
): Promise<string> {
  await page.goto("/parcours/candidats");
  await page.getByRole("button", { name: "Nouveau candidat" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau candidat" });
  await dialog.locator("#nc-first").fill(who.firstName);
  await dialog.locator("#nc-last").fill(who.lastName);
  await dialog.locator("#nc-email").fill(who.email);
  await dialog.getByRole("button", { name: "Enregistrer le candidat" }).click();
  await page.waitForURL(/\/benevoles\/P-\d+\?onglet=dossier&voir=arrivee/);
  return /\/benevoles\/(P-\d+)/.exec(page.url())?.[1] ?? "";
}

async function move(page: Page, button: string) {
  await page.getByRole("button", { name: button }).click();
  const dialog = page.getByRole("dialog", { name: button });
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toBeHidden();
}

/** From the first contact to the NIVOL. */
export async function finishArrival(page: Page, ref: string, lastName: string) {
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

/** Creates a link from « Arrivée », returns it: shown once, and copied (no e-mail leaves here). */
export async function createLink(page: Page): Promise<string> {
  await page.getByRole("button", { name: /Créer un (nouveau )?lien/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Créer le lien" }).click();
  const url = await dialog.locator("#dossier-link-url").inputValue();
  expect(url).toMatch(/\/dossier\/ouvrir#[A-Za-z0-9_-]{43}$/);
  await expect(dialog.getByText(/copie le lien et transmets-le/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Envoyer par e-mail" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  return url;
}

export async function phone(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
  });
  return { context, page: await context.newPage() };
}

export const title = (page: Page) => page.getByTestId("dossier-step-title");

/** Picks a pill (the input is visually hidden: its label is clicked). */
export async function choose(page: Page, id: string) {
  await page.locator(`label:has(#${id})`).click();
}

/** Birth date (AAAA-MM-JJ) of someone who turned `years` a month ago. */
export function bornYearsAgo(years: number): string {
  const day = new Date();
  day.setUTCFullYear(day.getUTCFullYear() - years);
  day.setUTCDate(day.getUTCDate() - 30);
  return day.toISOString().slice(0, 10);
}

const FORWARD = /^(Commencer|Continuer|Reprendre|Relire|Relire et envoyer)$/;

/** Checks shared by every screen of the form: axe, 16 px fields (no zoom on iOS), no sideways scroll. */
async function expectCleanStep(page: Page) {
  await expectNoSeriousViolation(page);
  const sizes = await page
    .locator("main input:not([type=radio], [type=checkbox], [type=file]), main select")
    .evaluateAll((all) => all.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  expect(sizes.filter((size) => size < 16)).toEqual([]);
  await expectNoHorizontalScroll(page);
}

/** Leaves a complete step. */
export async function next(page: Page, expected: string) {
  await page.getByRole("button", { name: FORWARD }).click();
  await expect(title(page)).toHaveText(expected);
  await expectCleanStep(page);
}

/** Leaves an incomplete step: a first press shows what is missing, the second moves on. */
export async function continueAnyway(page: Page, expected: string) {
  const left = (await title(page).textContent()) ?? "";
  await page.getByRole("button", { name: FORWARD }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Tu pourras y revenir." })).toBeVisible();
  await expect(title(page)).toHaveText(left);
  await expectCleanStep(page);
  await page.getByRole("button", { name: "Continuer quand même" }).click();
  await expect(title(page)).toHaveText(expected);
  await expectCleanStep(page);
}

export async function expectSaved(page: Page) {
  await expect(page.getByTestId("dossier-save-status")).toContainText("Enregistré à", {
    timeout: 15_000,
  });
}

export async function fillIdentity(page: Page, birthDate: string) {
  await page.getByText("Madame", { exact: true }).click();
  await page.locator("#dossier-identity-birthDate").fill(birthDate);
  await page.locator("#dossier-identity-birthCity").fill("Versailles");
  await page.locator("#dossier-identity-birthCountry").fill("France");
  await page.locator("#dossier-identity-birthDepartment").fill("78");
}

export async function fillContact(page: Page) {
  await page.locator("#dossier-contact-street").fill("1 rue des Exemples");
  await page.locator("#dossier-contact-postalCode").fill("78000");
  await page.locator("#dossier-contact-city").fill("Versailles");
  await page.locator("#dossier-contact-country").fill("France");
  await page.locator("#dossier-contact-phone").fill("06 39 98 00 01");
}

export async function fillEmergency(page: Page) {
  await page.locator("#dossier-emergency-lastName").fill("Exemple");
  await page.locator("#dossier-emergency-firstName").fill("Dominique");
  await page.locator("#dossier-emergency-relationship").fill("Sœur");
  await page.locator("#dossier-emergency-phone1").fill("06 39 98 00 02");
}

/** From the home to « Personne à prévenir », filled. */
async function fillFirstSteps(page: Page, birthDate: string) {
  await next(page, "Ton identité");
  await fillIdentity(page, birthDate);
  await next(page, "Te joindre");
  await fillContact(page);
  await next(page, "Personne à prévenir");
  await fillEmergency(page);
}

export async function fillProfile(page: Page) {
  await page.getByText("Formation", { exact: true }).click();
  await choose(page, "dossier-crf-alreadyVolunteer");
  await page.locator("#dossier-crf-nivol").fill("00012345678A");
  await page.getByRole("button", { name: "Ajouter une compétence" }).click();
  await page.locator("#dossier-skill-0").fill("Informatique");
  await choose(page, "dossier-profile-hasLicense");
  await page.getByText("B", { exact: true }).click();
  await expectSaved(page);
}

/** The only answer « Ton profil » requires. */
export async function sayNoLicence(page: Page) {
  await choose(page, "dossier-profile-hasLicense-1");
}

/** The four steps of an adult: ends on « Ton profil », filled. */
export async function fillAdultSteps(page: Page, birthDate: string) {
  await fillFirstSteps(page, birthDate);
  await next(page, "Ton profil");
  await fillProfile(page);
}

/** The five steps of a minor, without the authorisation: ends on « Ton parent ou tuteur », filled. */
export async function fillMinorSteps(
  page: Page,
  birthDate: string,
  parent: { lastName: string; email: string },
) {
  await fillFirstSteps(page, birthDate);
  await next(page, "Ton parent ou tuteur");
  await expect(page.getByText("Étape 4 sur 5").first()).toBeVisible();
  await page.getByText("Mère", { exact: true }).click();
  await page.locator("#dossier-guardian-firstName").fill("Dominique");
  await page.locator("#dossier-guardian-lastName").fill(parent.lastName);
  await page.locator("#dossier-guardian-phone").fill("06 39 98 00 03");
  await page.locator("#dossier-guardian-email").fill(parent.email);
}

export async function addAuthorisation(page: Page) {
  await page.locator("#dossier-file-PARENTAL_AUTH").setInputFiles({
    name: "autorisation-fictive.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% Fictif\n%%EOF\n"),
  });
  await expect(
    page.getByRole("button", { name: "Retirer autorisation-fictive.pdf" }),
  ).toBeVisible();
}

/** From the review: the information read, the dossier sent, the signature screens open. */
export async function sendDossier(page: Page) {
  await page.getByText(/J'ai lu l'information/).click();
  await page.getByRole("button", { name: "Envoyer mon dossier" }).click();
  await expect(signingTitle(page)).toHaveText("Signe tes trois documents");
}

export const signingTitle = (page: Page) => page.getByTestId("signing-title");

export async function drawSignature(page: Page) {
  const canvas = page.getByTestId("signature-canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas");
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 0; i <= 40; i += 1) {
    await page.mouse.move(
      box.x + 20 + (i * (box.width - 40)) / 40,
      box.y + box.height / 2 + Math.sin(i / 3) * (box.height / 5),
    );
  }
  await page.mouse.up();
}

/**
 * One signer: trace (or typed name), confirmation, « Signer ». No code. On
 * site, « Signer » waits for the identity checked by the responsible.
 */
export async function sign(page: Page, options: { typedName?: string; onSite?: boolean } = {}) {
  await page
    .getByRole("button", {
      name: /^(Commencer la signature|Signer en tant que parent ou tuteur)$/,
    })
    .click();
  await expect(signingTitle(page)).toHaveText(/signature/i);
  await expectNoSeriousViolation(page);
  if (options.typedName) {
    await page.getByRole("button", { name: "Écrire mon nom à la place" }).click();
    await page.locator("#signature-typed").fill(options.typedName);
  } else {
    await drawSignature(page);
  }
  await page.getByTestId("signature-validate").click();
  await expect(signingTitle(page)).toHaveText(options.onSite ? "Vérification" : "Confirmation");
  await expect(page.locator("#signing-code")).toHaveCount(0);
  const button = page.getByRole("button", { name: "Signer", exact: true });
  if (options.onSite) {
    await expect(page.locator("#signing-confirmed")).not.toBeChecked();
    await expect(button).toBeDisabled();
    await page.getByText(/J'ai vérifié l'identité de la personne/).click();
  }
  await expectNoSeriousViolation(page);
  await button.click();
}
