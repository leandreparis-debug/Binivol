import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  addAuthorisation,
  bornYearsAgo,
  createLink,
  createCandidate,
  drawSignature,
  expectNoSeriousViolation,
  fictitious,
  fillAdultSteps,
  fillMinorSteps,
  next,
  phone,
  sayNoLicence,
  sendDossier,
  sign,
  signingTitle,
} from "./dossierFlow";
import { isMobileProject, loginAs } from "./helpers";

/*
 * Electronic signature (step 8): the candidate signs on a phone from the
 * dossier link, without a code (ADR-072), the guardian of a minor signs in
 * turn, a responsible countersigns and downloads the charte.
 */

/** A candidate fills and sends the dossier on a phone; returns the phone page. */
async function sentDossier(
  browser: Browser,
  page: Page,
  who: ReturnType<typeof fictitious>,
  minor = false,
) {
  await loginAs(page, "diamant");
  const ref = await createCandidate(page, who);
  const url = await createLink(page);
  const candidate = await phone(browser);
  await candidate.page.goto(url);
  if (minor) {
    await fillMinorSteps(candidate.page, bornYearsAgo(15), {
      lastName: who.lastName,
      email: `parent.${who.email}`,
    });
    await addAuthorisation(candidate.page);
    await next(candidate.page, "Ton profil");
    await sayNoLicence(candidate.page);
  } else {
    await fillAdultSteps(candidate.page, "1995-04-12");
  }
  await next(candidate.page, "Relis ton dossier");
  // Sent: the link now opens the signature screens only.
  await sendDossier(candidate.page);
  return { ref, candidate };
}

test.describe("Signature électronique (mobile 390 px)", () => {
  test.describe.configure({ timeout: 180_000 });
  test.beforeEach(({}, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours candidat sur téléphone : projet mobile.");
  });

  test("le candidat signe au doigt sans code, le responsable contresigne et télécharge la charte", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Signe");
    const { ref, candidate } = await sentDossier(browser, page, who);
    await expect(signingTitle(candidate.page)).toHaveText("Signe tes trois documents");
    // Preview of each document before signature, generated on the fly.
    const preview = await candidate.page.request.get("/dossier/apercu/charte");
    expect(preview.headers()["content-type"]).toBe("application/pdf");
    expect(preview.headers()["cache-control"]).toContain("no-store");
    expect((await preview.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await expectNoSeriousViolation(candidate.page);

    await sign(candidate.page);
    // Signed: the link is used, the page says so.
    await expect(candidate.page.getByTestId("dossier-step-title")).toHaveText(
      "Le dossier est signé",
    );
    await expectNoSeriousViolation(candidate.page);
    // The règlement still opens for the candidate, the documents of the dossier do not.
    expect((await candidate.page.request.get("/dossier/apercu/reglement")).status()).toBe(200);
    expect((await candidate.page.request.get("/dossier/apercu/charte")).status()).toBe(403);
    await candidate.context.close();

    // The responsible countersigns (desktop).
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const responsible = await desk.newPage();
    await loginAs(responsible, "diamant");
    await responsible.goto(`/benevoles/${ref}?onglet=integration`);
    await expect(responsible.getByTestId("dossier-signature-state")).toContainText(
      "À contresigner",
    );
    await responsible.getByRole("link", { name: "Contresigner" }).click();
    await expect(responsible.getByRole("heading", { level: 1 })).toContainText("Contresigner");
    await expectNoSeriousViolation(responsible);
    await drawSignature(responsible);
    await responsible.getByTestId("signature-validate").click();
    await expect(responsible.getByTestId("countersign-done")).toBeVisible({ timeout: 60_000 });
    await expect(responsible.getByText(/Aucun e-mail n'est parti/)).toBeVisible();
    const rules = await responsible.request.get(`/benevoles/${ref}/dossier/apercu/reglement`);
    expect((await rules.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await expectNoSeriousViolation(responsible);

    // The charte in the Documents tab: download with the official name (filename*).
    await responsible.goto(`/benevoles/${ref}?onglet=documents`);
    const charte = responsible.getByRole("link", { name: /Charte/ }).first();
    const href = await charte.getAttribute("href");
    const file = await responsible.request.get(href ?? "");
    expect(file.status()).toBe(200);
    expect(file.headers()["content-disposition"]).toMatch(
      /filename\*=UTF-8''[^;]*_Charte-du-B%C3%A9n%C3%A9volat\.pdf/,
    );
    expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");

    // The final e-mail, logged: 5 attachments listed by name and size.
    const admin = await browser.newContext();
    const adminPage = await admin.newPage();
    await loginAs(adminPage, "topaze");
    await adminPage.goto("/admin/courriels");
    const finalMail = adminPage
      .getByRole("listitem")
      .filter({ hasText: who.email })
      .filter({ hasText: "dossier de bénévole est complet" })
      .first();
    await expect(finalMail.getByTestId("mail-attachments")).toContainText("Pièces jointes (5)");
    await expect(finalMail).toContainText("Règlement du bénévolat.pdf");
    // No signature code was ever sent.
    await expect(
      adminPage
        .getByRole("listitem")
        .filter({ hasText: who.email })
        .filter({ hasText: "Ton code de signature" }),
    ).toHaveCount(0);
    await admin.close();
    await desk.close();
  });

  test("un mineur : son parent ou tuteur signe à son tour, au clavier", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Mineur8");
    const { candidate } = await sentDossier(browser, page, who, true);
    await sign(candidate.page);
    await expect(signingTitle(candidate.page)).toHaveText("Au tour du parent ou tuteur");
    await expect(
      candidate.page.getByText("La signature du bénévole est enregistrée."),
    ).toBeVisible();
    await expectNoSeriousViolation(candidate.page);
    // Keyboard alternative: the name typed, shown in a handwriting font.
    await sign(candidate.page, {
      typedName: `Dominique ${who.lastName}`,
    });
    await expect(candidate.page.getByTestId("dossier-step-title")).toHaveText(
      "Le dossier est signé",
    );
    await candidate.context.close();
  });

  test("l'alternative clavier : un nom différent est refusé, le bon nom signe", async ({
    page,
    browser,
  }) => {
    const who = fictitious("Clavier");
    const { candidate } = await sentDossier(browser, page, who);
    await candidate.page.getByRole("button", { name: "Commencer la signature" }).click();
    await candidate.page.getByRole("button", { name: "Écrire mon nom à la place" }).click();
    await expectNoSeriousViolation(candidate.page);
    await candidate.page.locator("#signature-typed").fill(`Quelqu'un ${who.lastName}`);
    await candidate.page.getByTestId("signature-validate").click();
    await candidate.page.getByRole("button", { name: "Signer", exact: true }).click();
    // Refused by the server: back to the signature, with the expected name.
    await expect(candidate.page.getByText(/Saisis exactement ton nom complet/)).toBeVisible();
    await expect(signingTitle(candidate.page)).toHaveText("Ta signature");
    await candidate.page.getByRole("button", { name: "Écrire mon nom à la place" }).click();
    await candidate.page.locator("#signature-typed").fill(`${who.firstName} ${who.lastName}`);
    await candidate.page.getByTestId("signature-validate").click();
    await candidate.page.getByRole("button", { name: "Signer", exact: true }).click();
    await expect(candidate.page.getByTestId("dossier-step-title")).toHaveText(
      "Le dossier est signé",
    );
    await candidate.context.close();
  });
});
