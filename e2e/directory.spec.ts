import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_ACCOUNTS,
  expectNoHorizontalScroll,
  isMobileProject,
  loginAs,
  openAction,
} from "./helpers";

const ALL_STATUSES = "statut=ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT,CANDIDATE";

/** Everybody of the seed, candidates included: the same for every account (docs/permissions.md). */
const PEOPLE = 62;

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

/** « 62 bénévoles », above the list. */
const total = (page: Page) => page.getByRole("status").filter({ hasText: /^\d+ bénévoles?$/ });
const count = async (page: Page) => Number.parseInt(await total(page).innerText(), 10);

/** Every person-page link of the directory, all pages followed. */
async function directoryLinks(page: Page, query: string): Promise<string[]> {
  await page.goto(`/benevoles?${query}`);
  const hrefs: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const table = page.getByRole("table", { name: "Annuaire des bénévoles" });
    hrefs.push(
      ...(await table
        .locator("a[href^='/benevoles/P-']")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""))),
    );
    const next = page.getByRole("link", { name: "Page suivante" });
    if ((await next.count()) === 0) break;
    await page.goto((await next.getAttribute("href")) ?? "/benevoles");
  }
  return hrefs;
}

test.describe("Annuaire et fiche (bureau)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours bureau ; le mobile a son propre test (390 px).");
  });

  for (const { key } of DEMO_ACCOUNTS) {
    test(`${key} : ${String(PEOPLE)} personnes, autant de fiches ouvrables`, async ({ page }) => {
      await loginAs(page, key);
      await page.goto(`/benevoles?${ALL_STATUSES}`);
      await expect(total(page)).toHaveText(`${String(PEOPLE)} bénévoles`);
      const links = await directoryLinks(page, ALL_STATUSES);
      expect(new Set(links).size).toBe(PEOPLE);
      if (links[0]) {
        const response = await page.goto(links[0]);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("navigation", { name: "Sections de la fiche" })).toBeVisible();
      }
    });
  }

  test("TOPAZE cherche PSE sans ECG dans le panneau, puis retrouve ses filtres au retour", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles");
    const all = await count(page);
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filtres" });
    const skill = (side: string, code: string) =>
      panel.getByRole("group", { name: side }).getByRole("button", { name: code, exact: true });
    await skill("Avec", "PSE").click();
    await expect(page).toHaveURL(/avec=PSE$/);
    await expect(panel.getByRole("button", { name: /^Voir/ })).not.toHaveText(
      `Voir ${String(all)} bénévoles`,
    );
    await expect(skill("Avec", "PSE")).toBeFocused();
    const withPse = Number.parseInt(
      (await panel.getByRole("button", { name: /^Voir/ }).innerText()).replace("Voir ", ""),
      10,
    );
    // The other side: exactly the others.
    await skill("Sans", "PSE").click();
    await expect(page).toHaveURL(/\?sans=PSE$/);
    await expect(
      panel.getByRole("button", { name: `Voir ${String(all - withPse)} bénévoles` }),
    ).toBeVisible();
    await skill("Avec", "PSE").click();
    await skill("Sans", "Toutes les compétences").click();
    await skill("Sans", "ECG").click();
    await expect(page).toHaveURL(/avec=PSE&sans=ECG$/);
    await expectNoSeriousViolation(page);
    await panel.getByRole("button", { name: /^Voir/ }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: "Retirer : Sans ECG" })).toBeVisible();
    expect(await count(page)).toBeLessThanOrEqual(withPse);
    await expectNoSeriousViolation(page);

    const table = page.getByRole("table", { name: "Annuaire des bénévoles" });
    await table.locator("a[href^='/benevoles/P-']").first().click();
    await page.waitForURL(/\/benevoles\/P-\d+/);
    await page.goBack();
    await expect(page).toHaveURL(/avec=PSE&sans=ECG$/);
    await expect(page.getByRole("button", { name: "Filtres 2" })).toBeVisible();
  });

  test("deux choix très rapprochés sont gardés tous les deux", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles");
    await page.getByRole("searchbox", { name: "Chercher un nom ou un NIVOL" }).fill("a");
    await page.getByRole("button", { name: /^À recycler/ }).click();
    await page.getByRole("button", { name: "Dernière mission" }).click();
    await expect(page).toHaveURL(/\?q=a&raccourci=recycler&tri=mission$/);
    await expect(page.getByRole("button", { name: /^À recycler/ })).toHaveText(
      `À recycler ${String(await count(page))}`,
    );
  });

  test("choisir des personnes, copier leurs e-mails et les exporter", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginAs(page, "topaze");
    await page.goto("/benevoles?avec=PSE");
    const table = page.getByRole("table", { name: "Annuaire des bénévoles" });
    const boxes = table.getByRole("checkbox", { name: /^Choisir (?!toute)/ });
    for (const i of [0, 1, 2]) await boxes.nth(i).check({ force: true });
    const bar = page.getByRole("region", { name: "Personnes choisies" });
    await expect(bar.getByText(/^3 personnes choisies/)).toBeVisible();
    await expectNoSeriousViolation(page);
    await bar.getByRole("button", { name: "Copier les e-mails" }).click();
    await expect(bar.getByText(/e-mails? copiés?\./)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/@/);
    const download = page.waitForEvent("download");
    await bar.getByRole("link", { name: "Exporter" }).click();
    const stream = await (await download).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const lines = Buffer.concat(chunks).toString("utf8").trim().split(/\r?\n/);
    expect(lines).toHaveLength(4);
    // The selection empties when the filters change.
    await page.getByRole("button", { name: /^Secouristes/ }).click();
    await expect(bar).toBeHidden();
  });

  test("à 1024 px, avec un choix, la barre ne cache rien et reste seule à copier", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await loginAs(page, "topaze");
    await page.goto(`/benevoles?${ALL_STATUSES}`);
    const whole = page.getByRole("link", { name: "Exporter la liste (CSV)" });
    await expect(whole).toBeVisible();
    await page.getByRole("link", { name: "Page suivante" }).click();
    const back = page.getByRole("link", { name: "Première page" });
    await expect(back).toBeVisible();
    await page
      .getByRole("checkbox", { name: /^Choisir (?!toute)/ })
      .first()
      .check({ force: true });
    const bar = page.getByRole("region", { name: "Personnes choisies" });
    await expect(bar).toBeVisible();
    await expect(whole).toBeHidden();
    await expect(page.getByRole("button", { name: "Copier les e-mails" })).toHaveCount(1);
    // The room under the list comes one frame later (globals.css, reduced motion): scroll again then.
    await expect(async () => {
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      const link = await back.boundingBox();
      const top = await bar.boundingBox();
      expect((link?.y ?? 0) + (link?.height ?? Infinity)).toBeLessThanOrEqual(top?.y ?? 0);
    }).toPass({ timeout: 5_000 });
    await bar.getByRole("button", { name: "Annuler" }).click();
    await expect(whole).toBeVisible();
  });

  test("personne ne correspond : effacer, ou chercher plus large", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles?q=zzzz&avec=PSE");
    await expect(page.getByText("Personne ne correspond.")).toBeVisible();
    await expectNoSeriousViolation(page);
    await page.getByRole("link", { name: /^Chercher aussi parmi/ }).click();
    await expect(page).toHaveURL(/statut=ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT.*archives=1/);
    await page.getByRole("link", { name: "Effacer la recherche et les filtres" }).click();
    await expect(page).toHaveURL(/\/benevoles$/);
    await expect(page.getByRole("searchbox", { name: "Chercher un nom ou un NIVOL" })).toHaveValue(
      "",
    );
  });

  for (const width of [768, 900, 1023, 1024, 1100, 1280]) {
    test(`à ${String(width)} px, rien ne dépasse`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await loginAs(page, "topaze");
      await page.goto("/benevoles?raccourci=recycler&tri=mission");
      await expect(total(page)).toBeVisible();
      await expectNoHorizontalScroll(page);
      const table = page.getByRole("table", { name: "Annuaire des bénévoles" });
      await expect(table).toBeVisible({ visible: width >= 1024 });
      if (width >= 1024) {
        const over = await table.evaluate(
          (t) =>
            t.getBoundingClientRect().right - (t.parentElement?.getBoundingClientRect().right ?? 0),
        );
        expect(over).toBeLessThanOrEqual(0);
      }
    });
  }

  test("FORMAT ouvre la fiche complète, sans réduction aux formations", async ({ page }) => {
    await loginAs(page, "format");
    const [first] = await directoryLinks(page, "statut=ACTIVE");
    expect(first).toBeTruthy();
    expect((await page.goto(first ?? "/"))?.status()).toBe(200);
    const tabs = page.getByRole("navigation", { name: "Sections de la fiche" });
    await expect(tabs.getByRole("link")).toHaveText([
      "Aperçu",
      "Formations",
      "Activité",
      "Dossier",
    ]);
    await expect(page.getByText(/Fiche réduite/)).toHaveCount(0);
    await page.getByRole("button", { name: "Toutes les actions" }).click();
    const menu = page.getByRole("dialog");
    for (const shown of ["Modifier la fiche", "Changer le statut"]) {
      await expect(menu.getByRole("button", { name: shown })).toBeVisible();
    }
    await expectNoSeriousViolation(page);
    await page.goto(`${first ?? ""}?onglet=documents`);
    await expect(page).toHaveURL(/onglet=dossier#documents$/);
    await expect(
      page.getByRole("button", { name: "Afficher les données sensibles" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
    await expectNoSeriousViolation(page);
  });

  test("la fiche d'un candidat et celle d'un bénévole s'ouvrent pour tous ; une fiche inconnue est introuvable (404)", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    const [candidate] = await directoryLinks(page, "statut=CANDIDATE");
    const volunteers = await directoryLinks(page, "statut=ACTIVE");
    expect(candidate).toBeTruthy();
    const names: string[] = [];
    // The last volunteers of the list are no newcomers: DIAMANT does not follow them.
    const pages = [candidate ?? "/", volunteers.at(-1) ?? "/"];
    for (const href of pages) {
      await page.goto(href);
      names.push(await page.getByRole("heading", { level: 1 }).innerText());
    }
    for (const key of ["diamant", "format", "action", "sans-fonction"]) {
      await page.context().clearCookies();
      await loginAs(page, key);
      for (const [i, href] of pages.entries()) {
        expect((await page.goto(href))?.status(), `${key} ${href}`).toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(names[i] ?? "?");
      }
      expect((await page.goto("/benevoles/P-99999"))?.status(), key).toBe(404);
    }
  });

  test("TOPAZE passe une personne en Parti(e) et la voit dans l'historique", async ({ page }) => {
    await loginAs(page, "topaze");
    const [inactive] = await directoryLinks(page, "statut=INACTIVE");
    expect(inactive).toBeTruthy();
    await page.goto(inactive ?? "/");
    await openAction(page, "Changer le statut");
    const dialog = page.getByRole("dialog", { name: "Changer le statut" });
    await expectNoSeriousViolation(page);
    await dialog.getByLabel("Nouveau statut").selectOption("LEFT");
    // Required fields: refused field by field.
    await dialog.getByRole("button", { name: "Enregistrer le statut" }).click();
    await expect(dialog.getByText("La date de départ est obligatoire.")).toBeVisible();
    await dialog.getByLabel("Date de départ").fill("2026-10-31");
    await dialog.getByLabel("Motif de départ").selectOption("MOVED");
    await dialog.getByRole("button", { name: "Enregistrer le statut" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Parti(e)").first()).toBeVisible();
    await page.goto(`${inactive ?? ""}?onglet=historique`);
    await expect(page.getByText("Statut : de « Inactif » à « Parti(e) »")).toBeVisible();
    await expect(page.getByText("Départ", { exact: true })).toBeVisible();
  });

  test("DIAMANT modifie le téléphone d'un nouveau bénévole", async ({ page }) => {
    await loginAs(page, "diamant");
    const links = await directoryLinks(page, "statut=ACTIVE");
    expect(links.length).toBeGreaterThan(0);
    await page.goto(links[0] ?? "/");
    await openAction(page, "Modifier la fiche");
    const dialog = page.getByRole("dialog", { name: "Modifier l'identité et les coordonnées" });
    await expectNoSeriousViolation(page);
    await dialog.getByLabel("Téléphone", { exact: true }).fill("abc");
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(dialog.getByText(/Numéro invalide/)).toBeVisible();
    await dialog.getByLabel("Téléphone", { exact: true }).fill("+33 6 39 98 77 01");
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: /^Téléphone, / }).click();
    await expect(
      page.getByRole("dialog", { name: "Téléphone" }).getByText("06 39 98 77 01"),
    ).toBeVisible();
  });

  test("les données sensibles s'affichent à la demande, avec la mention de journalisation", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    const [first] = await directoryLinks(page, "statut=ACTIVE");
    await page.goto(`${first ?? ""}?onglet=dossier`);
    // Nothing sensitive in the page as rendered by the server.
    expect(await page.content()).not.toContain("Lieu de naissance");
    await page.getByRole("button", { name: "Afficher les données sensibles" }).click();
    await expect(page.getByText("Date de naissance")).toBeVisible();
    await expect(page.getByText("Personnes à prévenir")).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "Cette consultation est enregistrée." }),
    ).toBeVisible();
    await expectNoSeriousViolation(page);
  });

  test("dépôt d'un PDF, puis téléchargement", async ({ page }) => {
    await loginAs(page, "topaze");
    const [first] = await directoryLinks(page, "statut=ACTIVE");
    await page.goto(`${first ?? ""}?onglet=documents`);
    const pdf = Buffer.from("%PDF-1.7\n% Document fictif (e2e)\n%%EOF\n");
    await page.getByLabel("Type de document").selectOption("OTHER");
    await page.getByLabel("Fichier").setInputFiles({
      name: "attestation-fictive.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await page.getByRole("button", { name: "Déposer" }).click();
    await expect(page.getByText("Document déposé.")).toBeVisible();
    const download = page.waitForEvent("download");
    await page
      .getByRole("link", { name: /Télécharger Autre document.* attestation-fictive\.pdf/ })
      .first()
      .click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("attestation-fictive.pdf");
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(pdf)).toBe(true);

    // An .exe renamed .pdf is refused.
    await page.getByLabel("Fichier").setInputFiles({
      name: "facture.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("MZ\x90\x00 fictif"),
    });
    await page.getByRole("button", { name: "Déposer" }).click();
    await expect(page.getByText(/Seuls les fichiers PDF, JPEG et PNG sont acceptés/)).toBeVisible();
  });

  test("axe : annuaire, chaque onglet de la fiche", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles");
    await expectNoSeriousViolation(page);
    const [first] = await directoryLinks(page, "statut=ACTIVE");
    for (const tab of ["", "formations", "activite", "dossier", "integration", "historique"]) {
      await page.goto(tab ? `${first ?? ""}?onglet=${tab}` : (first ?? "/"));
      await expectNoSeriousViolation(page);
    }
  });
});

test.describe("Annuaire et fiche (mobile 390 px)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours mobile : vérifié sur le projet 390 px.");
  });

  test("liste en cartes, onglets de la fiche, sans défilement horizontal", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles");
    const cards = page.getByRole("list", { name: "Annuaire des bénévoles" });
    await expect(cards).toBeVisible();
    await expect(page.getByRole("table", { name: "Annuaire des bénévoles" })).toBeHidden();
    await expectNoHorizontalScroll(page);
    await cards.locator("a[href^='/benevoles/P-']").first().click();
    await page.waitForURL(/\/benevoles\/P-\d+/);
    const tabs = page.getByRole("navigation", { name: "Sections de la fiche" });
    await expect(tabs).toBeVisible();
    await tabs.getByRole("link", { name: "Dossier" }).click();
    await page.waitForURL(/onglet=dossier/);
    await page.getByRole("link", { name: "Voir l'historique" }).click();
    await page.waitForURL(/voir=historique/);
    await expect(page.getByRole("heading", { name: "Historique" })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  });

  test("le panneau des filtres monte du bas ; la liste reste sans défilement horizontal", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles");
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filtres" });
    const side = panel.getByRole("group", { name: "Sans" });
    await side.getByRole("button", { name: "PSE", exact: true }).click();
    await side.getByRole("button", { name: "PSC", exact: true }).click();
    await side.getByRole("button", { name: "Sans aucune" }).click();
    await expect(page).toHaveURL(/sans=PSE,PSC&sansMode=aucune$/);
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);
    await panel.getByRole("button", { name: /^(Voir|Personne)/ }).click();
    await expect(page.getByRole("button", { name: "Retirer : Sans PSE ni PSC" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Personnes choisies" })).toBeHidden();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  });

  test("à 320 px, aucun onglet de la fiche ne dépasse de l'écran", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await loginAs(page, "topaze");
    await page.goto("/benevoles?statut=ACTIVE");
    await page.locator("a[href^='/benevoles/P-']:visible").first().click();
    await page.waitForURL(/\/benevoles\/P-\d+/);
    const tabs = page.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link");
    await expect(tabs.first()).toBeVisible();
    const hrefs = await tabs.evaluateAll((all) => all.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs).toHaveLength(4);
    for (const href of hrefs) {
      await page.goto(href);
      await expect(page.locator("main h1")).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
});
