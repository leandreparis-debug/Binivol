import { expect, test, type Browser, type Page } from "@playwright/test";
import pg from "pg";
import { E2E_DATABASE_URL } from "../playwright.config";
import {
  createCandidate,
  createLink,
  expectNoSeriousViolation,
  expectSaved,
  fictitious,
  next,
  phone,
  sendDossier,
  signingTitle,
  title,
} from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs } from "./helpers";

/*
 * Online dossier on a real phone: several tabs, one cookie, a network that
 * comes and goes. Fictitious data only.
 */

/** A complete draft, all but the information on the data. */
async function fillDraft(ref: string, who: ReturnType<typeof fictitious>) {
  const data = {
    identity: {
      civility: "MME",
      firstName: who.firstName,
      lastName: who.lastName,
      birthDate: "1995-04-12",
      birthCity: "Versailles",
      birthDepartment: "78",
      birthCountry: "France",
    },
    contact: {
      street: "1 rue des Exemples",
      postalCode: "78000",
      city: "Versailles",
      country: "France",
      phone: "0639980001",
      email: who.email,
    },
    emergency: {
      lastName: "Exemple",
      firstName: "Dominique",
      relationship: "Sœur",
      phone1: "0639980002",
    },
    profile: { hasLicense: false },
  };
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `UPDATE dossier_submissions SET data = $1, schema_version = 5
        WHERE status = 'DRAFT' AND person_id = (SELECT id FROM persons WHERE ref = $2)`,
      [JSON.stringify(data), ref],
    );
    expect(rowCount).toBe(1);
  } finally {
    await db.end();
  }
}

/** A candidate with a complete draft and her link. */
async function candidate(responsible: Page, tag: string) {
  const who = fictitious(tag);
  const ref = await createCandidate(responsible, who);
  const url = await createLink(responsible);
  await fillDraft(ref, who);
  return { ...who, ref, url };
}

/** A phone of its own for the limit of openings per address. */
async function ownPhone(browser: Browser, n: number) {
  const device = await phone(browser);
  await device.context.setExtraHTTPHeaders({ "x-forwarded-for": `203.0.113.${String(n)}` });
  return device;
}

const city = (page: Page) => page.locator("#dossier-identity-birthCity");
const saveStatus = (page: Page) => page.getByTestId("dossier-save-status");
const OTHER = "Un autre dossier est ouvert sur ce téléphone. Rouvre ton lien.";

async function openIdentity(page: Page, url: string, firstName: string) {
  await page.goto(url);
  await expect(title(page)).toHaveText(`Bonjour ${firstName}`);
  await page.getByRole("button", { name: /^Ton identité/ }).click();
  await expect(title(page)).toHaveText("Ton identité");
}

/** The browser never hides a tab here: the event is sent by hand. */
const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test.describe("Dossier en ligne, plusieurs onglets et réseau faible (390 px)", () => {
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours candidat sur téléphone : projet mobile.");
    await loginAs(page, "diamant");
  });

  test("deux dossiers dans deux onglets : aucun n'écrit ni ne signe l'autre", async ({
    page,
    browser,
  }) => {
    const a = await candidate(page, "OngletA");
    const b = await candidate(page, "OngletB");
    const { context, page: tabA } = await ownPhone(browser, 1);
    await openIdentity(tabA, a.url, a.firstName);
    const tabB = await context.newPage();
    await openIdentity(tabB, b.url, b.firstName);

    // Saving from the first tab: refused, what is typed stays.
    await city(tabA).fill("Rennes");
    await expect(tabA.getByRole("alert").filter({ hasText: OTHER })).toBeVisible();
    await expect(city(tabA)).toHaveValue("Rennes");
    await expectNoSeriousViolation(tabA);
    await expectNoHorizontalScroll(tabA);
    await tabB.reload();
    await expect(title(tabB)).toHaveText(`Bonjour ${b.firstName}`);
    await tabB.getByRole("button", { name: /^Ton identité/ }).click();
    await expect(city(tabB)).toHaveValue("Versailles");

    // The link of the first one opened again: its answer can be saved.
    const again = await context.newPage();
    await again.goto(a.url);
    await expect(title(again)).toHaveText(`Bonjour ${a.firstName}`);
    await tabA.getByRole("button", { name: "Réessayer d'enregistrer" }).click();
    await expectSaved(tabA);

    // Both sent, both waiting for a signature.
    await again.reload();
    await next(again, "Relis ton dossier");
    await sendDossier(again);
    await tabB.goto("about:blank");
    await tabB.goto(b.url);
    await next(tabB, "Relis ton dossier");
    await sendDossier(tabB);

    // The cookie is now the second one's.
    await again.getByRole("button", { name: "Commencer la signature" }).click();
    await again.getByRole("button", { name: "Écrire mon nom à la place" }).click();
    await again.locator("#signature-typed").fill(`${a.firstName} ${a.lastName}`);
    await again.getByTestId("signature-validate").click();
    await again.getByRole("button", { name: "Signer", exact: true }).click();
    await expect(again.getByRole("alert").filter({ hasText: OTHER })).toBeVisible();
    await tabB.reload();
    await expect(signingTitle(tabB)).toHaveText("Signe tes trois documents");
    await context.close();
  });

  test("un ancien onglet qui revient montre les réponses données dans l'autre", async ({
    page,
    browser,
  }) => {
    const who = await candidate(page, "Ancien");
    const { context, page: old } = await ownPhone(browser, 2);
    await openIdentity(old, who.url, who.firstName);
    await city(old).fill("Rennes");
    await expectSaved(old);
    const recent = await context.newPage();
    await openIdentity(recent, who.url, who.firstName);
    await expect(city(recent)).toHaveValue("Rennes");
    await city(recent).fill("Brest");
    await expectSaved(recent);

    await comeBack(old);
    await expect(city(old)).toHaveValue("Brest");
    // The step stays open, and typing goes on from the latest answers.
    await expect(title(old)).toHaveText("Ton identité");
    await city(old).fill("Brest Nord");
    await expectSaved(old);
    await comeBack(recent);
    await expect(city(recent)).toHaveValue("Brest Nord");
    await context.close();
  });

  test("partir par un lien juste après la frappe garde la réponse", async ({ page, browser }) => {
    const who = await candidate(page, "Partir");
    const { context, page: form } = await ownPhone(browser, 3);
    await openIdentity(form, who.url, who.firstName);
    await city(form).fill("Rennes");
    const opened = context.waitForEvent("page");
    await form.getByRole("link", { name: /Confidentialité/ }).click();
    await expect(await opened).toHaveURL(/\/confidentialite$/);
    await expect(city(form)).toHaveValue("Rennes");
    await expectSaved(form);
    await context.close();

    // On site, on the responsible's phone.
    await page.goto(`/benevoles/${who.ref}?onglet=integration`);
    await page.getByRole("button", { name: "Remplir sur place" }).click();
    await page.waitForURL(/sur-place/);
    await page.getByRole("button", { name: /^Ton identité/ }).click();
    await expect(city(page)).toHaveValue("Rennes");
    await city(page).fill("Brest");
    await page.getByRole("link", { name: "Rendre l'appareil au responsable" }).click();
    await page.waitForURL(/voir=arrivee/);
    await expect(async () => {
      await page.goto(`/benevoles/${who.ref}/dossier/sur-place`);
      await page.getByRole("button", { name: /^Ton identité/ }).click();
      await expect(city(page)).toHaveValue("Brest", { timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });

  test("réseau coupé puis revenu : rien n'est perdu, le lien n'est pas dit invalide", async ({
    page,
    browser,
  }) => {
    const who = await candidate(page, "Reseau");
    const { context, page: form } = await ownPhone(browser, 4);

    // The exchange of the link fails, then succeeds with the same token.
    await form.route("**/dossier/ouvrir", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await form.goto(who.url);
    await expect(form.getByRole("alert").filter({ hasText: "Connexion impossible" })).toBeVisible();
    await expectNoSeriousViolation(form);
    await form.unroute("**/dossier/ouvrir");
    await form.getByRole("button", { name: "Réessayer" }).click();
    await expect(title(form)).toHaveText(`Bonjour ${who.firstName}`);
    await form.getByRole("button", { name: /^Ton identité/ }).click();

    // The browser says it is offline.
    await context.setOffline(true);
    await city(form).fill("Rennes");
    await expect(saveStatus(form)).toContainText("Connexion perdue");
    await comeBack(form);
    await expect(city(form)).toHaveValue("Rennes");
    await context.setOffline(false);
    await expectSaved(form);

    // Coming back without a network and with everything saved: the page stays.
    await context.setOffline(true);
    await comeBack(form);
    await form.waitForTimeout(500);
    await expect(city(form)).toHaveValue("Rennes");
    await context.setOffline(false);

    // A weak network: nothing passes, and no « online » event will come.
    await form.route("**/dossier", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await city(form).fill("Brest");
    await expect(saveStatus(form)).toContainText("Enregistrement impossible pour le moment.");
    await expectNoHorizontalScroll(form);
    await form.unroute("**/dossier");
    await expectSaved(form);
    await form.reload();
    await form.getByRole("button", { name: /^Ton identité/ }).click();
    await expect(city(form)).toHaveValue("Brest");
    await context.close();
  });
});
