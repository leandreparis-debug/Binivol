import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousViolation } from "./dossierFlow";
import { expectNoHorizontalScroll, isMobileProject, loginAs } from "./helpers";

/*
 * The person page, on a phone and on a computer: reaching her, the journal,
 * the people to notify, registering then validating from « Aperçu », the
 * addresses of the former tabs. Review and countersignature: dossier.spec.ts.
 * Runs late: it registers somebody in a training.
 */

/** Address, without its query, of the first active volunteer whose page has a phone and an e-mail. */
async function reachable(page: Page): Promise<string> {
  await page.goto("/benevoles?statut=ACTIVE");
  const hrefs = await page
    .locator('a[href^="/benevoles/P-"]')
    .evaluateAll((all) => all.map((a) => (a.getAttribute("href") ?? "").split("?")[0] ?? ""));
  for (const href of new Set(hrefs)) {
    await page.goto(`${href}?onglet=dossier`);
    const contacts = page.getByRole("region", { name: "Coordonnées" });
    await expect(contacts).toBeVisible();
    const values = await contacts.locator('a[href^="tel:"], a[href^="mailto:"]').count();
    if (values >= 2) return href;
  }
  throw new Error("Aucune personne active avec un téléphone et un e-mail dans le seed.");
}

test("joindre la personne : un appui au téléphone, un grand numéro à l'ordinateur", async ({
  page,
}, info) => {
  await loginAs(page, "sans-fonction");
  const person = await reachable(page);
  await page.goto(person);
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  if (isMobileProject(info)) {
    await expect(header.getByRole("link", { name: /^Appeler / })).toHaveAttribute(
      "href",
      /^tel:\+33\d{9}$/,
    );
    await expect(header.getByRole("link", { name: /^Écrire à / })).toHaveAttribute(
      "href",
      /^mailto:/,
    );
    await expect(header.getByRole("button", { name: /^Téléphone, / })).toBeHidden();
    return;
  }
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await expect(header.getByRole("link", { name: /^Appeler / })).toBeHidden();
  await header.getByRole("button", { name: /^Téléphone, / }).click();
  const dialog = page.getByRole("dialog", { name: "Téléphone" });
  const number = dialog.getByText(/^\d\d( \d\d){4}$/);
  await expect(number).toBeVisible();
  const size = await number.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(size).toBeGreaterThanOrEqual(28);
  await expectNoSeriousViolation(page);
  await dialog.getByRole("button", { name: "Copier le numéro" }).click();
  await expect(dialog.getByRole("button", { name: "Copié" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await number.textContent(),
  );
});

test("le journal : écrire, relire, retirer", async ({ page }) => {
  const account = await loginAs(page, "action");
  const person = await reachable(page);
  const text = `Commentaire fictif ${String(Date.now())}`;
  await page.goto(person);
  await page.getByRole("button", { name: "Toutes les actions" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Écrire dans le journal" }).click();
  const field = page.getByLabel("Ajouter un commentaire");
  await expect(field).toBeVisible();
  await field.fill(`${text}\nDeuxième ligne`);
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(page.getByText("Commentaire ajouté.")).toBeVisible();
  await expect(field).toHaveValue("");

  await page.reload();
  const line = page.getByRole("listitem").filter({ hasText: text });
  await expect(line).toContainText(account.name);
  await expect(line.getByText("Deuxième ligne")).toBeVisible();

  await line.getByRole("button", { name: /^Retirer le commentaire/ }).click();
  const dialog = page.getByRole("dialog", { name: "Retirer ce commentaire ?" });
  await expect(dialog).toContainText("Il disparaît du journal.");
  await expectNoSeriousViolation(page);
  await dialog.getByRole("button", { name: "Retirer" }).click();
  await expect(dialog).toBeHidden();
  await expect(line).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Ajouter un commentaire")).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);
});

test("la personne à prévenir : rien avant le bouton, puis « Masquer »", async ({ page }) => {
  await loginAs(page, "topaze");
  const person = await reachable(page);
  // The reveal is the only Server Action this test may send.
  let actions = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"]) actions += 1;
  });
  const html = (await (await page.goto(`${person}?onglet=dossier`))?.text()) ?? "";
  expect(html).toContain("Personne à prévenir");
  const block = page.getByRole("region", { name: "Personne à prévenir" });
  await expect(block.getByText(/Chaque consultation est enregistrée\./)).toBeVisible();
  await expect(block.locator("dl")).toHaveCount(0);
  await expect(block.getByRole("listitem")).toHaveCount(0);
  expect(actions).toBe(0);
  await block.getByRole("button", { name: "Afficher la personne à prévenir" }).click();
  const hide = block.getByRole("button", { name: "Masquer la personne à prévenir" });
  await expect(hide).toBeFocused();
  expect(actions).toBe(1);
  // Somebody is noted, and none of what appeared was in the HTML of the server.
  const name = (await block.getByRole("heading", { level: 3 }).first().textContent()) ?? "";
  expect(name).not.toBe("");
  expect(html).not.toContain(name);
  for (const link of await block.locator('a[href^="tel:"], a[href^="mailto:"]').all()) {
    const value = (await link.textContent())?.trim() ?? "";
    expect(value).not.toBe("");
    expect(html).not.toContain(value);
  }
  await expectNoSeriousViolation(page);
  await hide.click();
  await expect(block.locator("dl")).toHaveCount(0);
  await expect(
    block.getByRole("button", { name: "Afficher la personne à prévenir" }),
  ).toBeFocused();
});

test("inscrire puis valider une formation depuis l'aperçu", async ({ page }, info) => {
  test.skip(isMobileProject(info), "Une seule inscription : elle change les listes.");
  await loginAs(page, "format");
  await page.goto("/benevoles?statut=ACTIVE");
  const hrefs = await page
    .locator('a[href^="/benevoles/P-"]')
    .evaluateAll((all) => all.map((a) => (a.getAttribute("href") ?? "").split("?")[0] ?? ""));
  const todo = page.getByRole("region", { name: "À traiter" });
  const register = todo.getByRole("button", { name: /^Inscrire / });
  let found = false;
  for (const href of new Set(hrefs)) {
    await page.goto(href);
    await expect(todo).toBeVisible();
    found = (await register.count()) > 0;
    if (found) break;
  }
  expect(found, "une personne du seed a une formation à inscrire").toBe(true);
  const name = (await register.first().getAttribute("aria-label")) ?? "";
  const code = /^Inscrire (?:en )?(\S+?),? /.exec(`${name} `)?.[1] ?? "";
  expect(code).not.toBe("");
  await register.first().click();
  const dialog = page.getByRole("dialog");
  await expectNoSeriousViolation(page);
  const other = dialog.getByText("Une autre date");
  if ((await other.count()) > 0) await other.click();
  await dialog.locator('input[type="date"]').fill(new Date().toISOString().slice(0, 10));
  await dialog.getByRole("button", { name: /^(Inscrire|Enregistrer)/ }).click();
  await expect(dialog).toBeHidden();

  await todo.getByRole("button", { name: new RegExp(`^Valider ${code}`) }).click();
  const validate = page.getByRole("dialog");
  await validate.getByRole("button", { name: /^(Valider|Enregistrer)/ }).click();
  await expect(validate).toBeHidden();
  await expect(todo.getByRole("button", { name: new RegExp(`^Valider ${code}`) })).toHaveCount(0);
});

test("chaque ancienne adresse mène au bon bloc", async ({ page }) => {
  await loginAs(page, "diamant");
  const person = await reachable(page);
  for (const [old, search, id] of [
    ["integration", "?onglet=dossier&voir=arrivee", "arrivee"],
    ["fonctions", "?onglet=formations", "fonctions"],
    ["suivi", "?onglet=activite", "suivi"],
    ["documents", "?onglet=dossier", "documents"],
    ["historique", "?onglet=dossier&voir=historique", "historique"],
  ] as const) {
    await page.goto(`${person}?onglet=${old}`);
    await expect(page).toHaveURL(`${person}${search}#${id}`);
    await expect(page.locator(`#${id}`)).toBeInViewport();
  }
});

test("axe et largeur : les quatre onglets, et les blocs ouverts", async ({ page }, info) => {
  test.setTimeout(120_000);
  await loginAs(page, "topaze");
  const person = await reachable(page);
  const widths = isMobileProject(info) ? [390, 320] : [1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    for (const search of [
      "?onglet=apercu",
      "?onglet=formations",
      "?onglet=activite",
      "?onglet=dossier",
      "?onglet=dossier&voir=arrivee",
      "?onglet=dossier&voir=historique",
    ]) {
      await page.goto(`${person}${search}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoSeriousViolation(page);
      await expectNoHorizontalScroll(page);
    }
  }
});
