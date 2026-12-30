import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { E2E_DATABASE_URL } from "../playwright.config";
import {
  addAuthorisation,
  bornYearsAgo,
  continueAnyway,
  createLink,
  createCandidate,
  expectNoSeriousViolation,
  expectSaved,
  fictitious,
  fillContact,
  fillEmergency,
  fillIdentity,
  fillMinorSteps,
  fillProfile,
  next,
  phone,
  sayNoLicence,
  sendDossier,
  sign,
  signingTitle,
  title,
} from "./dossierFlow";
import { isMobileProject, loginAs } from "./helpers";

/*
 * Online dossier: link created and copied by DIAMANT (log driver: no e-mail
 * leaves), filled in four steps (five under 18) on a
 * phone, in a separate session, signed, then reviewed, reported and
 * countersigned. Fictitious data only.
 */

/** Replaces the draft of `ref` with one saved by the previous version of the form (nine steps). */
async function storeOldDraft(ref: string, who: ReturnType<typeof fictitious>) {
  const data = {
    identity: {
      civility: "MME",
      firstName: who.firstName,
      lastName: who.lastName,
      birthName: "Naissancefictive",
      usageName: who.lastName,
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
    crf: { alreadyVolunteer: true, activities: ["Formation grand public"] },
    emergency: {
      lastName: "Exemple",
      firstName: "Dominique",
      relationship: "Sœur",
      phone1: "0639980002",
    },
    profile: {
      skills: [{ label: "Informatique", level: "CONFIRMED" }, { label: "Cuisine" }],
      diplomas: [{ code: "PSC", label: "PSC", year: "21", issuer: "CRF" }],
      profession: "Comptable",
      licenses: ["B"],
    },
  };
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `UPDATE dossier_submissions SET data = $1, schema_version = 3
        WHERE status = 'DRAFT' AND person_id = (SELECT id FROM persons WHERE ref = $2)`,
      [JSON.stringify(data), ref],
    );
    expect(rowCount).toBe(1);
  } finally {
    await db.end();
  }
}

test.describe("Dossier en ligne (mobile 390 px)", () => {
  // Long flows (two or three sessions, axe on every step).
  test.describe.configure({ timeout: 120_000 });
  test.beforeEach(({}, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours candidat sur téléphone : projet mobile.");
  });

  test("lien copié, dossier rempli en deux fois, signé une fois, reporté puis contresigné", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Majeur");
    await loginAs(page, "diamant");
    const ref = await createCandidate(page, who);
    const url = await createLink(page);
    await expect(page.getByTestId("dossier-link").first()).toContainText("Actif");

    const candidate = await phone(browser);
    const token = url.split("#").at(-1) ?? "";
    // No request address ever holds the token (it is in the fragment); only the
    // POST of the exchange action carries it, in its body.
    const seen: { url: string; method: string; body: string }[] = [];
    candidate.page.on("request", (r) => {
      seen.push({ url: r.url(), method: r.method(), body: r.postData() ?? "" });
    });
    await candidate.page.goto(url);
    // The token is exchanged for a cookie: it leaves the address bar.
    await expect(candidate.page).toHaveURL(/\/dossier$/);
    expect(candidate.page.url()).not.toContain(token);
    expect(seen.filter((r) => r.url.includes(token))).toEqual([]);
    const carriers = seen.filter((r) => r.body.includes(token));
    expect(carriers.map((r) => [r.method, new URL(r.url).pathname])).toEqual([
      ["POST", "/dossier/ouvrir"],
    ]);
    await expect(title(candidate.page)).toHaveText(`Bonjour ${who.firstName}`);
    await expectNoSeriousViolation(candidate.page);

    // A step left incomplete does not hold the candidate back.
    await next(candidate.page, "Ton identité");
    await expect(candidate.page.getByText("Étape 1 sur 4").first()).toBeVisible();
    await fillIdentity(candidate.page, "1995-04-12");
    await candidate.page.locator("#dossier-identity-birthCity").fill("");
    await continueAnyway(candidate.page, "Te joindre");
    await fillContact(candidate.page);
    await next(candidate.page, "Personne à prévenir");
    await fillEmergency(candidate.page);
    await expectSaved(candidate.page);
    await candidate.context.close();

    // Second time: the browser was closed, the link opens the same draft again.
    const again = await phone(browser);
    await again.page.goto(url);
    await expect(again.page).toHaveURL(/\/dossier$/);
    const steps = again.page.getByRole("list", { name: "Étapes du dossier" });
    await expect(steps.getByRole("listitem")).toHaveCount(4);
    await expect(steps.getByRole("listitem").nth(0)).toContainText("1 à compléter");
    await expect(steps.getByRole("listitem").nth(1)).toContainText("Complet");
    await expect(steps.getByRole("listitem").nth(3)).toContainText("À remplir");
    await expect(again.page.getByRole("button", { name: "Reprendre" })).toBeVisible();
    await next(again.page, "Ton identité");
    await continueAnyway(again.page, "Te joindre");
    await next(again.page, "Personne à prévenir");
    await next(again.page, "Ton profil");
    await continueAnyway(again.page, "Relis ton dossier");

    // Sending is refused: the missing answers are listed, each with its step.
    await again.page.getByRole("button", { name: "Envoyer mon dossier" }).click();
    await expect(again.page.getByText("À compléter avant l'envoi (2)")).toBeVisible();
    await expect(again.page.getByText("Dis si tu as le permis de conduire.")).toBeVisible();
    await expect(again.page.getByText("La ville de naissance est obligatoire.")).toBeVisible();
    await expect(again.page.getByText(/Coche la case/)).toBeVisible();
    await expect(again.page.getByText(/Le dossier est incomplet/)).toBeVisible();
    await expectNoSeriousViolation(again.page);
    await again.page.getByRole("button", { name: "Compléter l'étape Ton identité" }).click();
    await expect(title(again.page)).toHaveText("Ton identité");
    await again.page.locator("#dossier-identity-birthCity").fill("Versailles");
    await next(again.page, "Te joindre");
    await next(again.page, "Personne à prévenir");
    await next(again.page, "Ton profil");
    await fillProfile(again.page);
    await next(again.page, "Relis ton dossier");
    await expect(again.page.getByText("Informatique")).toBeVisible();
    await expect(again.page.getByText("00012345678A")).toBeVisible();
    // Sent: the page goes straight to the signature screens.
    await sendDossier(again.page);
    await expectNoSeriousViolation(again.page);

    // Sent, not signed yet: the same link now opens the signature screens only.
    await again.page.goto(url);
    await expect(signingTitle(again.page)).toHaveText("Signe tes trois documents");
    await expect(again.page.getByRole("button", { name: "Envoyer mon dossier" })).toHaveCount(0);
    // One signature for the three documents.
    await sign(again.page);
    await expect(title(again.page)).toHaveText("Le dossier est signé");
    await again.context.close();

    // Review: page empty → checked by default; NIVOL never reportable.
    await page.goto(`/benevoles/${ref}?onglet=integration`);
    await page.getByRole("link", { name: "Voir le dossier" }).click();
    await page.getByRole("button", { name: "Afficher le dossier" }).click();
    const street = page.getByTestId("review-street");
    await expect(street).toContainText("1 rue des Exemples");
    await expect(street.getByRole("checkbox")).toBeChecked();
    await expect(page.getByTestId("review-nivol")).toContainText("Non reporté");
    await expect(page.getByTestId("review-nivol").getByRole("checkbox")).toHaveCount(0);
    await expectNoSeriousViolation(page);
    await page.getByRole("button", { name: /Reporter dans la fiche/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Report effectué" })).toBeVisible();
    await expect(page.getByTestId("review-street")).toContainText("Identique");

    // The page now holds the reported values.
    await page.goto(`/benevoles/${ref}?onglet=dossier`);
    const contacts = page.getByRole("region", { name: "Coordonnées" });
    await expect(contacts.getByText("06 39 98 00 01").locator("visible=true")).toBeVisible();

    await page.goto(`/benevoles/${ref}/dossier/contresigner`);
    await page.getByRole("button", { name: "Écrire mon nom à la place" }).click();
    await page.locator("#signature-typed").fill("Maé Démo");
    await page.getByTestId("signature-validate").click();
    await expect(page.getByTestId("countersign-done")).toBeVisible({ timeout: 60_000 });

    // Back on the page: « Arrivée » is open, the documents are one tap away.
    await page.getByRole("link", { name: "Retour à la fiche" }).last().click();
    await expect(page).toHaveURL(`/benevoles/${ref}?onglet=dossier&voir=arrivee#arrivee`);
    const arrival = page.getByRole("region", { name: "Arrivée" });
    await expect(arrival.getByRole("button", { name: "Passer à « Rencontre »" })).toBeVisible();
    await expect(arrival.getByText(/^Contresigné pour la Croix-Rouge/)).toBeVisible();
    // Still at the first step: nothing to finalize yet.
    await expect(page.getByRole("button", { name: "Finaliser l'intégration" })).toHaveCount(0);
    await expect(
      page.locator("#documents").getByRole("link", { name: /^Télécharger Charte du bénévole/ }),
    ).toBeVisible();
  });

  test("un brouillon commencé dans l'ancien formulaire s'ouvre, se complète et s'envoie", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Ancien");
    await loginAs(page, "diamant");
    const ref = await createCandidate(page, who);
    const url = await createLink(page);
    await storeOldDraft(ref, who);

    const candidate = await phone(browser);
    await candidate.page.goto(url);
    await expect(title(candidate.page)).toHaveText(`Bonjour ${who.firstName}`);
    await expect(candidate.page.getByText(/Une partie de tes réponses précédentes/)).toHaveCount(0);
    // Nothing no longer asked holds it back: no level, no diploma, no word on the NIVOL.
    await candidate.page.getByRole("button", { name: /^Ton profil/ }).click();
    await expect(title(candidate.page)).toHaveText("Ton profil");
    await expect(candidate.page.getByRole("checkbox", { name: "Formation" })).toBeChecked();
    // Categories already chosen: a « Oui ». A volunteer is asked for her NIVOL, it can wait.
    await expect(candidate.page.locator("#dossier-profile-hasLicense")).toBeChecked();
    await expect(candidate.page.getByRole("checkbox", { name: "B", exact: true })).toBeChecked();
    await expect(candidate.page.getByLabel("Ton NIVOL")).toHaveValue("");
    await expect(candidate.page.getByText("Formation grand public")).toHaveCount(0);
    await expect(candidate.page.locator("#dossier-skill-0")).toHaveValue("Informatique");
    await expect(candidate.page.locator("#dossier-skill-1")).toHaveValue("Cuisine");
    await next(candidate.page, "Relis ton dossier");
    await expect(candidate.page.getByText(/À compléter avant l'envoi/)).toHaveCount(0);
    await expect(candidate.page.getByText("À compléter", { exact: true })).toBeVisible();
    await expect(candidate.page.getByText(/Comptable|PSC/)).toHaveCount(0);
    // A NIVOL of a wrong form is said, and does not hold the dossier back.
    await candidate.page.getByRole("button", { name: "Modifier : Ton profil" }).click();
    await candidate.page.getByLabel("Ton NIVOL").fill("0001234");
    await expect(candidate.page.getByText(/^À vérifier : 11 chiffres/)).toBeVisible();
    await expectNoSeriousViolation(candidate.page);
    await expectSaved(candidate.page);
    await next(candidate.page, "Relis ton dossier");
    await expect(candidate.page.getByText("0001234 (à vérifier)")).toBeVisible();
    await expect(candidate.page.getByText("Naissancefictive", { exact: true })).toBeVisible();
    await sendDossier(candidate.page);
    await candidate.context.close();

    // Reported without a level: the page shows the label alone, never an invented level.
    await page.goto(`/benevoles/${ref}/dossier`);
    await page.getByRole("button", { name: "Afficher le dossier" }).click();
    await expect(page.getByTestId("review-street")).toBeVisible();
    await expect(page.getByTestId("review-nivol")).toContainText("NIVOL à vérifier");
    // A married person: her name at birth beside the name of the page, which stays.
    await expect(page.getByTestId("review-birthName")).toContainText("Naissancefictive");
    await expect(page.getByTestId("review-birthName").getByRole("checkbox")).toBeChecked();
    await expectNoSeriousViolation(page);
    await page.getByRole("button", { name: /Reporter dans la fiche/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Report effectué" })).toBeVisible();
    await page.goto(`/benevoles/${ref}?onglet=formations`);
    await expect(page.getByText("Informatique", { exact: true })).toBeVisible();
    await expect(page.getByText(/Débutant|Confirmé/)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(who.lastName);
  });

  test("un candidat de 15 ans : cinq étapes, autorisation obligatoire, deux signatures sur le même téléphone", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Mineur");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    const url = await createLink(page);
    const candidate = await phone(browser);
    await candidate.page.goto(url);
    await fillMinorSteps(candidate.page, bornYearsAgo(15), {
      lastName: who.lastName,
      email: `parent.${who.email}`,
    });

    // Without the authorisation: every screen opens, the sending is refused.
    await continueAnyway(candidate.page, "Ton profil");
    await sayNoLicence(candidate.page);
    await next(candidate.page, "Relis ton dossier");
    await candidate.page.getByText(/J'ai lu l'information/).click();
    await candidate.page.getByRole("button", { name: "Envoyer mon dossier" }).click();
    await expect(candidate.page.getByText("À compléter avant l'envoi (1)")).toBeVisible();
    await expect(candidate.page.getByText(/Le dossier est incomplet/)).toBeVisible();
    await candidate.page
      .getByRole("button", { name: "Compléter l'étape Ton parent ou tuteur" })
      .click();
    await expect(title(candidate.page)).toHaveText("Ton parent ou tuteur");
    await expect(candidate.page.getByText(/autorisation parentale est obligatoire/)).toBeVisible();
    await addAuthorisation(candidate.page);
    await next(candidate.page, "Ton profil");
    await next(candidate.page, "Relis ton dossier");
    await candidate.page.getByRole("button", { name: "Envoyer mon dossier" }).click();
    await expect(signingTitle(candidate.page)).toHaveText("Signe tes trois documents");
    await expect(
      candidate.page.getByText("Ton parent ou tuteur signera ensuite la charte."),
    ).toBeVisible();

    await sign(candidate.page);
    await expect(signingTitle(candidate.page)).toHaveText("Au tour du parent ou tuteur");
    // Link opened again between the two signatures: still the parent's turn.
    await candidate.page.goto(url);
    await expect(signingTitle(candidate.page)).toHaveText("Au tour du parent ou tuteur");
    await sign(candidate.page);
    await expect(title(candidate.page)).toHaveText("Le dossier est signé");
    await candidate.context.close();
  });

  test("un candidat de 17 ans : pas d'autorisation à fournir, son parent ou tuteur signe", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Ado");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    const url = await createLink(page);
    const candidate = await phone(browser);
    await candidate.page.goto(url);
    await fillMinorSteps(candidate.page, bornYearsAgo(17), {
      lastName: who.lastName,
      email: `parent.${who.email}`,
    });
    await next(candidate.page, "Ton profil");
    await sayNoLicence(candidate.page);
    await next(candidate.page, "Relis ton dossier");
    await sendDossier(candidate.page);
    await sign(candidate.page);
    await expect(signingTitle(candidate.page)).toHaveText("Au tour du parent ou tuteur");
    await sign(candidate.page);
    await expect(title(candidate.page)).toHaveText("Le dossier est signé");
    await candidate.context.close();
  });

  test("la page rechargée juste après la frappe garde la dernière réponse", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Recharge");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    const url = await createLink(page);
    const candidate = await phone(browser);
    await candidate.page.goto(url);
    await next(candidate.page, "Ton identité");
    await candidate.page.locator("#dossier-identity-birthCity").fill("Versailles");
    await candidate.page.reload();
    await candidate.page.getByRole("button", { name: /^Ton identité/ }).click();
    await expect(candidate.page.locator("#dossier-identity-birthCity")).toHaveValue("Versailles");
    await candidate.context.close();
  });

  test("un lien inconnu, révoqué ou sans session donne la même page neutre", async ({
    page,
    browser,
  }) => {
    const neutral = async (p: Page) => {
      await expect(p.getByRole("heading", { level: 1 })).toHaveText("Ce lien n'est plus valable.");
      await expect(p.getByText("Contacte l'unité locale.")).toBeVisible();
    };
    const visitor = await phone(browser);
    await visitor.page.goto("/dossier/ouvrir#" + "x".repeat(43));
    await expect(visitor.page).toHaveURL(/\/dossier\/lien-invalide$/);
    await neutral(visitor.page);
    await expectNoSeriousViolation(visitor.page);
    await visitor.page.goto("/dossier");
    await neutral(visitor.page);

    const who = fictitious("Revoque");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    const first = await createLink(page);
    // A new link revokes the previous one.
    await createLink(page);
    await visitor.page.goto(first);
    await neutral(visitor.page);
    await visitor.context.close();
  });

  test("mode sur place : sans navigation, bandeau et retour au responsable", async ({ page }) => {
    const who = fictitious("SurPlace");
    await loginAs(page, "diamant");
    const ref = await createCandidate(page, who);
    await page.getByRole("button", { name: "Remplir sur place" }).click();
    await page.waitForURL(new RegExp(`/benevoles/${ref}/dossier/sur-place$`));
    await expect(page.getByRole("region", { name: "Mode sur place" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /Navigation principale/ })).toHaveCount(0);
    await next(page, "Ton identité");
    await page.locator("#dossier-identity-birthCity").fill("Versailles");
    await expectSaved(page);
    await page.getByRole("link", { name: "Rendre l'appareil au responsable" }).click();
    await page.waitForURL(new RegExp(`/benevoles/${ref}\\?onglet=dossier&voir=arrivee`));
    await expect(page.getByTestId("dossier-link").first()).toContainText("Sur place");
  });

  test("mode sur place, 15 ans : mêmes étapes, identité vérifiée pour chaque signataire", async ({
    page,
  }) => {
    const who = fictitious("SurPlaceMineur");
    await loginAs(page, "diamant");
    const ref = await createCandidate(page, who);
    await page.getByRole("button", { name: "Remplir sur place" }).click();
    await page.waitForURL(new RegExp(`/benevoles/${ref}/dossier/sur-place$`));
    await fillMinorSteps(page, bornYearsAgo(15), {
      lastName: who.lastName,
      email: `parent.${who.email}`,
    });
    await addAuthorisation(page);
    await next(page, "Ton profil");
    await sayNoLicence(page);
    await next(page, "Relis ton dossier");
    await sendDossier(page);
    await sign(page, { onSite: true });
    await expect(signingTitle(page)).toHaveText("Au tour du parent ou tuteur");
    await sign(page, { onSite: true });
    // The end screen: everyone has signed, nothing is left to do.
    await expect(title(page)).toHaveText("Le dossier est signé");
    await expect(page.getByText(/Il reste une étape/)).toHaveCount(0);
    await expectNoSeriousViolation(page);
    await page.getByRole("link", { name: "Rendre l'appareil au responsable" }).first().click();
    await page.waitForURL(new RegExp(`/benevoles/${ref}\\?onglet=dossier&voir=arrivee`));
    await expect(page.getByTestId("dossier-signature-state")).toContainText("À contresigner");
  });
});
