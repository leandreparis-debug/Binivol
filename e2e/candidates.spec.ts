import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isMobileProject, loginAs } from "./helpers";

async function expectNoSeriousViolation(page: Page) {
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

/** Unique fictitious identity for this run (retries included). */
function fictitious(tag: string) {
  const n = `${String(Date.now()).slice(-7)}${String(Math.floor(Math.random() * 90 + 10))}`;
  return {
    firstName: `Test${tag}`,
    lastName: `Fictif${n}`,
    email: `e2e.${tag.toLowerCase()}.${n}@exemple.test`,
    nivol: `00098${n.slice(-6)}E`,
  };
}

async function createCandidate(page: Page, who: ReturnType<typeof fictitious>) {
  await page.goto("/parcours/candidats");
  await page.getByRole("button", { name: "Nouveau candidat" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau candidat" });
  await dialog.locator("#nc-first").fill(who.firstName);
  await dialog.locator("#nc-last").fill(who.lastName);
  await dialog.locator("#nc-email").fill(who.email);
  await dialog.getByRole("button", { name: "Enregistrer le candidat" }).click();
  await page.waitForURL(/\/benevoles\/P-\d+\?onglet=dossier&voir=arrivee/);
}

/** The rows of the candidates, whatever the title of the list says. */
const candidateRows = (page: Page) => page.getByTestId("candidate-row");

async function move(page: Page, button: string, note?: string) {
  await page.getByRole("button", { name: button }).click();
  const dialog = page.getByRole("dialog", { name: button });
  if (note) await dialog.getByLabel(/^Note/).fill(note);
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toBeHidden();
}

test("le bouton de la prochaine étape : appeler, un écran dépassé, puis envoyer le dossier", async ({
  page,
  context,
}) => {
  const who = fictitious("Etape");
  const name = `${who.firstName} ${who.lastName}`;
  await loginAs(page, "diamant");
  await createCandidate(page, who);
  const arrival = page.url();
  await page.goto("/parcours/candidats");
  const row = candidateRows(page).filter({ hasText: who.lastName });
  await expect(row).toBeVisible();
  const call = page.getByRole("button", { name: `Appeler : ${name}` });
  const dialog = page.getByRole("dialog", { name });

  // Meanwhile, somebody else moves her on: nothing is written over it.
  await call.focus();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Prochaine étape").fill("Écrire jeudi (fictif)");
  const other = await context.newPage();
  await other.goto(arrival);
  await move(other, "Passer à « Rencontre »");
  await other.close();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog.getByRole("alert")).toContainText("a changé entre-temps");
  await expectNoSeriousViolation(page);
  await dialog.getByRole("button", { name: "Recharger" }).click();
  await expect(dialog.getByText(/La page est à jour/)).toBeVisible();
  await expect(dialog.getByLabel("Prochaine étape")).toHaveValue("Écrire jeudi (fictif)");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Prochaine relance le" })).toBeVisible();
  await expect(call).toBeFocused();
  await expect(row).toContainText("Écrire jeudi (fictif)");
  await expect(row).toContainText("Rencontre");

  // Committed, nothing due: the dossier comes next, on her page.
  await page.goto(arrival);
  await move(page, "Passer à « Engagement confirmé »");
  await page.goto("/parcours/candidats?etape=CONFIRMED");
  await page.getByRole("link", { name: `Envoyer : ${name}` }).click();
  await page.waitForURL(/voir=arrivee/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByRole("button", { name: "Créer un lien de dossier" })).toBeVisible();
});

test.describe("Candidats (mobile 390 px)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours de saisie sur téléphone : projet mobile.");
  });

  test("DIAMANT crée un candidat, le mène jusqu'à Gaia, le finalise et retrouve son point à 3 mois", async ({
    page,
  }) => {
    const who = fictitious("Mobile");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `${who.firstName} ${who.lastName}`,
    );
    await expect(page.getByText("Étape 1 sur 6")).toBeVisible();
    await move(page, "Passer à « Engagement confirmé »");
    await move(page, "Passer à « Dossier »");
    await move(page, "Passer à « Création Gaia »");
    await expect(page.getByText("Étape 5 sur 6")).toBeVisible();

    // Opened as from the directory, without a tab: the last message must stay.
    await page.goto(page.url().split("?")[0] ?? "");
    await page.getByRole("button", { name: "Finaliser l'intégration" }).click();
    const finalize = page.getByRole("dialog", { name: "Finaliser l'intégration" });
    await finalize.getByLabel("NIVOL").fill(` ${who.nivol.slice(0, 5)} ${who.nivol.slice(5)} `);
    await finalize.getByRole("button", { name: "Finaliser" }).click();
    const done = page.getByRole("status").filter({ hasText: /Intégration finalisée/ });
    await expect(done).toBeFocused();
    await expect(done).toBeInViewport();
    await expect(page.getByText("Actif", { exact: true }).first()).toBeVisible();
    await expect(page).toHaveURL(/\?onglet=dossier&voir=arrivee#arrivee$/);

    // Mentorships left the page (decision 6).
    await expect(page.getByText(/parrain/i)).toHaveCount(0);

    await page.goto(`${page.url().split("?")[0] ?? ""}?onglet=suivi`);
    await expect(page.getByText("Point à 3 mois")).toBeVisible();
  });
});

test.describe("Candidats (bureau)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours bureau ; la saisie mobile a son propre test.");
  });

  test("assistant Gaia : DIAMANT copie la fiche, coche la liste, saisit le NIVOL ; la personne passe en Actif", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const who = fictitious("Gaia");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    const ref = /\/benevoles\/(P-\d+)/.exec(page.url())?.[1] ?? "";
    await move(page, "Passer à « Engagement confirmé »");
    await move(page, "Passer à « Dossier »");
    await move(page, "Passer à « Création Gaia »");

    // « Relances en retard » of /chiffres opens exactly the candidates it counts.
    await page.goto("/chiffres");
    const overdue = page
      .getByRole("region", { name: "Intégration" })
      .getByRole("link", { name: /^Relances en retard \d+$/ });
    await overdue.click();
    await expect(page).toHaveURL(/\/parcours\/candidats\?responsable=tous&retard=1$/);
    await expect(candidateRows(page).first()).toBeVisible();
    // The former address applies the same filter, and choosing it again removes it.
    // Another test may make or call a candidate between two pages: all are read again together.
    await expect(async () => {
      await page.goto("/chiffres");
      const count = Number(/\d+/.exec(await overdue.innerText())?.[0]);
      expect(count).toBeGreaterThan(0);
      const address = (await overdue.getAttribute("href")) ?? "";
      for (const [from, to] of [
        [address, /\/parcours\/candidats\?responsable=tous&retard=1$/],
        ["/candidats?relance=1", /\/parcours\/candidats\?retard=1$/],
      ] as const) {
        await page.goto(from);
        await expect(page).toHaveURL(to);
        const rows = await candidateRows(page).allTextContents();
        expect(rows).toHaveLength(count);
        for (const text of rows) expect(text).toContain("À rappeler depuis le");
      }
    }).toPass({ timeout: 15_000 });
    // Not the tab, which says « 2 relances en retard » when another test made a late candidate.
    const late = page
      .getByRole("navigation", { name: "Filtrer les candidats" })
      .getByRole("link", { name: "Relances en retard" });
    await expect(late).toHaveAttribute("aria-current", "true");
    await late.click();
    await expect(page).toHaveURL(/\/parcours\/candidats$/);
    await expect(candidateRows(page).filter({ hasText: who.lastName })).toBeVisible();

    // Her row says « NIVOL à ajouter », and has its own filter.
    await page.goto("/parcours/candidats?gaia=1");
    const row = candidateRows(page).filter({ hasText: who.lastName });
    await expect(row).toContainText("NIVOL à ajouter");
    await expectNoSeriousViolation(page);

    await page.goto(`/benevoles/${ref}?onglet=integration`);
    await page.getByRole("button", { name: "Afficher la fiche Gaia" }).click();
    const sheet = page.getByTestId("gaia-sheet");
    await expect(sheet).toContainText(who.firstName);
    await page.getByRole("button", { name: "Tout copier" }).click();
    await expect(page.getByText("Toute la fiche est copiée.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.split("\n")[0]).toMatch(/^Civilité\t/);
    expect(copied).toContain(`Prénom\t${who.firstName}`);
    await expectNoSeriousViolation(page);

    const checklist = page.getByTestId("gaia-checklist");
    await checklist.getByText("Personne créée dans Gaia").click();
    await expect(checklist).toContainText("Coché par Maé Démo");

    await page.getByRole("button", { name: "Finaliser l'intégration" }).click();
    const finalize = page.getByRole("dialog", { name: "Finaliser l'intégration" });
    await finalize.getByLabel("NIVOL").fill(who.nivol);
    await finalize.getByRole("button", { name: "Finaliser" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /Intégration finalisée/ }),
    ).toBeVisible();

    await page.goto(`/benevoles?q=${encodeURIComponent(who.lastName)}`);
    const listed = page.getByRole("row").filter({ hasText: who.lastName });
    await expect(listed.getByText("Actif", { exact: true })).toBeVisible();
  });

  for (const key of ["action", "sans-fonction"]) {
    test(`${key} ouvre les candidats, en crée un et le fait avancer`, async ({ page }) => {
      const who = fictitious("Partage");
      await loginAs(page, key);
      expect((await page.goto("/parcours/candidats"))?.status()).toBe(200);
      await createCandidate(page, who);
      await move(page, "Passer à « Rencontre »");
      await expect(page.getByText("Étape 2 sur 6")).toBeVisible();
      await page.goto("/parcours/candidats");
      await expect(candidateRows(page).filter({ hasText: who.lastName })).toBeVisible();
    });
  }

  test("le doublon est détecté, « Créer quand même » est possible", async ({ page }) => {
    const who = fictitious("Doublon");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    await page.goto("/parcours/candidats");
    await page.getByRole("button", { name: "Nouveau candidat" }).click();
    const dialog = page.getByRole("dialog", { name: "Nouveau candidat" });
    await dialog.locator("#nc-first").fill(who.firstName.toUpperCase());
    await dialog.locator("#nc-last").fill(who.lastName);
    await dialog.locator("#nc-email").fill(`autre.${who.email}`);
    await dialog.getByRole("button", { name: "Enregistrer le candidat" }).click();
    const duplicates = page.getByRole("dialog", { name: "Personnes déjà connues" });
    await expect(duplicates.getByText(`${who.firstName} ${who.lastName}`)).toBeVisible();
    await expect(duplicates.getByText(/même nom et prénom/)).toBeVisible();
    await expect(
      duplicates.getByText("Une candidature est déjà en cours pour cette personne."),
    ).toBeVisible();
    await expectNoSeriousViolation(page);
    await duplicates.getByRole("button", { name: "Créer quand même" }).click();
    await page.waitForURL(/voir=arrivee/);
  });

  test("une personne partie est réengagée depuis la détection des doublons", async ({ page }) => {
    await loginAs(page, "diamant");
    await page.goto("/benevoles?statut=LEFT");
    const emails = await page
      .getByRole("table", { name: "Annuaire des bénévoles" })
      .locator("a[href^='mailto:']")
      .evaluateAll((links) =>
        links.map((a) => (a.getAttribute("href") ?? "").replace("mailto:", "")),
      );
    let reengaged = false;
    for (const email of emails) {
      await page.goto("/parcours/candidats");
      await page.getByRole("button", { name: "Nouveau candidat" }).click();
      const dialog = page.getByRole("dialog", { name: "Nouveau candidat" });
      await dialog.locator("#nc-first").fill("Retour");
      await dialog.locator("#nc-last").fill("Fictif");
      await dialog.locator("#nc-email").fill(email);
      await dialog.getByRole("button", { name: "Enregistrer le candidat" }).click();
      const button = page.getByRole("button", { name: "C'est la même personne : réengager" });
      await expect(page.getByRole("dialog", { name: "Personnes déjà connues" })).toBeVisible();
      if ((await button.count()) === 0) continue;
      await button.first().click();
      await page.waitForURL(/voir=arrivee/);
      await expect(page.getByText("Parti(e)").first()).toBeVisible();
      await expect(page.getByText("Candidature en cours")).toBeVisible();
      reengaged = true;
      break;
    }
    expect(reengaged).toBe(true);
  });

  test("abandon puis reprise d'une candidature", async ({ page }) => {
    const who = fictitious("Abandon");
    await loginAs(page, "diamant");
    await createCandidate(page, who);
    await move(page, "Passer à « Rencontre »");
    await page.getByRole("button", { name: "Abandonner" }).click();
    const dialog = page.getByRole("dialog", { name: "Abandonner" });
    await expectNoSeriousViolation(page);
    await dialog.getByRole("button", { name: "Abandonner la candidature" }).click();
    await expect(dialog.getByText("Le motif d'abandon est obligatoire.")).toBeVisible();
    await dialog.getByLabel("Motif d'abandon").selectOption("NO_RESPONSE");
    await dialog.getByRole("button", { name: "Abandonner la candidature" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Ne répond plus")).toBeVisible();
    await page.getByRole("button", { name: "Reprendre à « Rencontre »" }).click();
    await page
      .getByRole("dialog", { name: "Reprendre à « Rencontre »" })
      .getByRole("button", { name: "Enregistrer" })
      .click();
    await expect(page.getByText("Étape 2 sur 6")).toBeVisible();
    await expect(page.getByText("De « Abandon » à « Rencontre »")).toBeVisible();
  });

  test("axe : /parcours/candidats, « Arrivée » et ses boîtes de dialogue", async ({ page }) => {
    await loginAs(page, "diamant");
    await page.goto("/parcours/candidats");
    await expectNoSeriousViolation(page);
    await page.getByRole("button", { name: "Nouveau candidat" }).click();
    await expectNoSeriousViolation(page);
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: /^Gaia/ }).click();
    await expect(page.getByRole("heading", { name: "Création Gaia" })).toBeVisible();
    await expectNoSeriousViolation(page);
    // Somebody of the seed: another test may be integrating its own « Fictif » meanwhile.
    await candidateRows(page)
      .filter({ hasNotText: /Fictif\d/ })
      .first()
      .click();
    await page.waitForURL(/voir=arrivee/);
    await expectNoSeriousViolation(page);
    await page.getByRole("button", { name: "Finaliser l'intégration" }).click();
    await expectNoSeriousViolation(page);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Modifier le suivi" }).click();
    await expectNoSeriousViolation(page);
  });
});
