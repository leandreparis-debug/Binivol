import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import {
  addAuthorisation,
  bornYearsAgo,
  createCandidate,
  createLink,
  drawSignature,
  fictitious,
  fillAdultSteps,
  fillMinorSteps,
  finishArrival,
  next,
  phone,
  sayNoLicence,
  sendDossier,
  sign,
  signingTitle,
} from "../dossierFlow";
import { insert, isoIn, query } from "../facts";
import { isMobileProject, loginAs, openAction } from "../helpers";

/*
 * The life of a volunteer: a pause with a planned return, the return and the
 * departure of somebody of the seed, then the whole path of two people, an
 * adult and a minor with her parent, from the first contact to the purge.
 * (Group entry, teams and appointments: formations.spec.ts; follow-up point:
 * suivi.spec.ts.) Runs late. The erasure setting is OFF, as on a first start.
 */

test("pause, reprise puis départ d'un même bénévole", async ({ page }, testInfo) => {
  test.skip(isMobileProject(testInfo), "Parcours de bureau.");
  await loginAs(page, "topaze");
  await page.goto("/benevoles?statut=ACTIVE");
  const href = (await page.locator('a[href^="/benevoles/P-"]').last().getAttribute("href")) ?? "";
  await page.goto(href);
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });

  const change = async (status: string, fill?: () => Promise<void>) => {
    await openAction(page, "Changer le statut");
    const dialog = page.getByRole("dialog");
    await dialog.locator("#status-choice").selectOption(status);
    if (fill) await fill();
    await dialog.getByRole("button", { name: "Enregistrer le statut" }).click();
    await expect(dialog).toBeHidden();
  };

  const inThreeWeeks = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
  await change("PAUSED", async () => {
    await page.getByRole("dialog").getByLabel("Reprise prévue").fill(inThreeWeeks);
    await page.getByRole("dialog").getByLabel("Motif").fill("Examens (fictif)");
  });
  await expect(header.getByText("En pause").first()).toBeVisible();

  await change("ACTIVE");
  await expect(header.getByText("Actif").first()).toBeVisible();

  await change("LEFT", async () => {
    const dialog = page.getByRole("dialog");
    await dialog.locator("#left-at").fill(new Date().toISOString().slice(0, 10));
    await dialog.locator("#left-reason").selectOption("MOVED");
  });
  await expect(header.getByText("Parti(e)").first()).toBeVisible();
  await page.goto(`${href.split("?")[0] ?? ""}?onglet=historique`);
  await expect(page.getByText(/pause/i).first()).toBeVisible();
});

/** « Changer le statut » from the person page. */
async function changeStatus(page: Page, status: string, fill?: (dialog: Locator) => Promise<void>) {
  await openAction(page, "Changer le statut");
  const dialog = page.getByRole("dialog");
  await dialog.locator("#status-choice").selectOption(status);
  await fill?.(dialog);
  await dialog.getByRole("button", { name: "Enregistrer le statut" }).click();
  await expect(dialog).toBeHidden();
}

/** The dossier filled and signed on a phone, by the parent too for a minor. */
async function signOnPhone(
  browser: Browser,
  url: string,
  who: ReturnType<typeof fictitious>,
  minor: boolean,
) {
  const { context, page } = await phone(browser);
  await page.goto(url);
  if (minor) {
    const parent = { lastName: who.lastName, email: `parent.${who.email}` };
    await fillMinorSteps(page, bornYearsAgo(16), parent);
    await addAuthorisation(page);
    await next(page, "Ton profil");
    await sayNoLicence(page);
  } else await fillAdultSteps(page, bornYearsAgo(30));
  await next(page, "Relis ton dossier");
  await sendDossier(page);
  await sign(page);
  if (minor) {
    await expect(signingTitle(page)).toHaveText("Au tour du parent ou tuteur");
    await sign(page, { typedName: `Dominique ${who.lastName}` });
  }
  await expect(page.getByTestId("dossier-step-title")).toHaveText("Le dossier est signé");
  await context.close();
}

/** From the page of a trainee: registered for today, then obtained. */
async function obtain(page: Page, training: string, open: RegExp) {
  await page.getByRole("button", { name: open }).click();
  const register = page.getByRole("dialog");
  await register.getByLabel("Date", { exact: true }).selectOption({ label: "Une autre date" });
  await register.getByLabel("Jour").fill(isoIn(0));
  const save = register.getByRole("button", { name: /^Inscrire/ });
  await save.click();
  const anyway = register.getByRole("button", { name: "Enregistrer quand même" });
  await expect(async () => {
    if (await anyway.isVisible()) await anyway.click();
    await expect(register).toBeHidden({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^Valider ${training}`) }).click();
  const result = page.getByRole("dialog", { name: "Valider la formation" });
  await result.getByText("Obtenue", { exact: true }).click();
  await result.getByRole("button", { name: "Enregistrer" }).click();
  await expect(result).toBeHidden();
}

for (const minor of [false, true]) {
  test(`toute la vie d'${minor ? "une mineure, avec son parent" : "un adulte"}, du premier contact à la purge`, async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours de bureau, le dossier sur un téléphone.");
    test.setTimeout(300_000);
    const who = fictitious(minor ? "Vieminor" : "Vieadulte");
    const name = `${who.firstName} ${who.lastName}`;

    // First contact, dossier signed on a phone, countersigned.
    await loginAs(page, "topaze");
    const ref = await createCandidate(page, who);
    await signOnPhone(browser, await createLink(page), who, minor);
    await page.goto(`/benevoles/${ref}?onglet=dossier&voir=arrivee`);
    await page.getByRole("link", { name: "Contresigner" }).click();
    await drawSignature(page);
    await page.getByTestId("signature-validate").click();
    await expect(page.getByTestId("countersign-done")).toBeVisible({ timeout: 60_000 });
    const [signed] = await query<{ kinds: string[]; id: string }>(
      `SELECT p.id, array_agg(s.signer_role::text ORDER BY s.signer_role::text) AS kinds
       FROM persons p JOIN dossier_submissions d ON d.person_id = p.id
       JOIN signatures s ON s.submission_id = d.id WHERE p.ref = $1 GROUP BY p.id`,
      [ref],
    );
    const personId = signed?.id ?? "";
    expect(signed?.kinds).toHaveLength(minor ? 3 : 2);

    // Her answers go to her page.
    await page.goto(`/benevoles/${ref}/dossier`);
    await page.getByRole("button", { name: "Afficher le dossier" }).click();
    await page.getByRole("button", { name: /Reporter dans la fiche/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Report effectué" })).toBeVisible();

    // The NIVOL: she becomes a trainee, and nothing is erased.
    await finishArrival(page, ref, who.lastName);
    const kept = async () =>
      (
        await query<{ birth: boolean; street: string | null; erased: boolean }>(
          `SELECT birth_date IS NOT NULL AS birth, street,
                  (address_erased_at IS NOT NULL OR birth_erased_at IS NOT NULL
                   OR erasure_due_at IS NOT NULL) AS erased
           FROM person_sensitive WHERE person_id = $1`,
          [personId],
        )
      )[0];
    const sensitive = { birth: true, street: "1 rue des Exemples", erased: false };
    expect(await kept()).toEqual(sensitive);

    // The gear, then a post of today as a trainee, where she was present.
    const steps = `/parcours/stagiaires/${ref}`;
    await page.goto(steps);
    const field = page.getByRole("region", { name: "Terrain" });
    await field.getByRole("button", { name: /^Fixer une date/ }).click();
    const gear = page.getByRole("dialog", { name: "Découverte du matériel" });
    await gear.getByRole("radio", { name: "Faite" }).check();
    await gear.getByRole("button", { name: "Enregistrer" }).click();
    await expect(field.getByText(/^Fait le /)).toBeVisible();
    await field.getByRole("button", { name: /^Choisir un poste/ }).click();
    await page
      .getByRole("dialog", { name: "Choisir un poste" })
      .getByRole("link", { name: "Une autre date" })
      .click();
    await page.getByRole("textbox", { name: "Nom", exact: true }).fill(`Poste de ${who.firstName}`);
    await page.getByLabel(/^Date/).fill(isoIn(-1));
    await page.getByLabel(/^Début/).fill("09:00");
    await page.getByLabel(/^Fin/).fill("13:00");
    await page
      .getByRole("radiogroup", { name: "Pour" })
      .getByText("UL Versailles", { exact: true })
      .click();
    await page.getByRole("button", { name: "Enregistrer la mission" }).click();
    await expect(page.getByText("1 présent", { exact: true })).toBeVisible();

    // The modules of the common core, then the PSE: the track is over.
    await page.goto(steps);
    await expect(field.getByText(/^Fait le /)).toHaveCount(2);
    for (const code of ["CRB", "GQS", "TCAU", "TCAS"])
      await obtain(page, code, new RegExp(`^Inscrire en ${code}`));
    await obtain(page, "PSE", /^Inscrire au PSE/);
    await page.goto(steps);
    await expect(page).toHaveURL(new RegExp(`/benevoles/${ref}`));

    // One more mission, a pause, the return, the departure.
    const [mission] = await query<{ id: string }>("SELECT id FROM missions WHERE name = $1", [
      `Poste de ${who.firstName}`,
    ]);
    expect(mission?.id).toBeTruthy();
    await page.goto(`/benevoles/${ref}?onglet=activite`);
    await expect(page.getByText(`Poste de ${who.firstName}`).first()).toBeVisible();
    await changeStatus(page, "PAUSED", async (dialog) => {
      await dialog.getByLabel("Reprise prévue").fill(isoIn(21));
      await dialog.getByLabel("Motif").fill("Examens (fictif)");
    });
    await changeStatus(page, "ACTIVE");
    await changeStatus(page, "LEFT", async (dialog) => {
      await dialog.locator("#left-at").fill(isoIn(0));
      await dialog.locator("#left-reason").selectOption("MOVED");
    });
    expect(await kept()).toEqual(sensitive);
    // A task of somebody about her: it outlives her, without her.
    const [me] = await query<{ id: string }>("SELECT id FROM users ORDER BY email LIMIT 1");
    const taskId = await insert("todos", {
      title: "Rendre le badge (fictif)",
      owner_id: me?.id,
      person_id: personId,
    });

    // Her data, with the documents she signed.
    const archive = await page.request.get(`/api/rgpd/${ref}`);
    expect(archive.status()).toBe(200);
    const zip = await archive.body();
    for (const file of ["donnees.json", "resume.pdf", "documents/"])
      expect(zip.includes(file), file).toBe(true);
    const files = await query<{ id: string }>("SELECT id FROM documents WHERE person_id = $1", [
      personId,
    ]);
    expect(files.length).toBeGreaterThanOrEqual(4);
    const document = `/api/documents/${files[0]?.id ?? ""}`;
    expect((await page.request.get(document)).status()).toBe(200);

    // The purge on her request: nothing of her is left, the task stays.
    await page.goto("/admin/purge");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Effacer la fiche" }) });
    await form.getByLabel(/^Référence de la fiche/).fill(ref);
    await form.getByLabel(/^Motif/).fill("Demande écrite (fictif)");
    await form.getByLabel(/^Confirmation/).fill("PURGER");
    await form.getByRole("button", { name: "Effacer la fiche" }).click();
    await expect(page.getByText("Fiche effacée.")).toBeVisible();
    expect((await page.goto(`/benevoles/${ref}`))?.status()).toBe(404);
    expect((await page.request.get(document)).status()).toBe(404);
    expect((await page.request.get(`/api/rgpd/${ref}`)).status()).toBe(404);
    const tables = await query<{ name: string }>(
      `SELECT tablename::text AS name FROM pg_tables
       WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    for (const { name: table } of tables) {
      const [left] = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "${table}" t
         WHERE strpos(to_jsonb(t)::text, $1) > 0 OR strpos(to_jsonb(t)::text, $2) > 0
            OR strpos(to_jsonb(t)::text, $3) > 0`,
        [personId, who.lastName, who.email],
      );
      expect(left?.n, `${table} : une trace de ${name}`).toBe(0);
    }
    expect(await query("SELECT person_id FROM todos WHERE id = $1", [taskId])).toEqual([
      { person_id: null },
    ]);
  });
}
