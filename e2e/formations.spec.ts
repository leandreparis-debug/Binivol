import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { formatDate, formatDayInWords, toParisDay } from "../src/lib/dates";
import { isoDay } from "../src/lib/todos";
import {
  chooseDate,
  expectNoHorizontalScroll,
  isMobileProject,
  loginAs,
  mainNav,
  sectionNav,
} from "./helpers";

/*
 * Lot 3: a date from its creation to « À inscrire », on desktop and at
 * 390 px; the former Trouver (ACTION), an appointment (LASER). Runs late: entries change
 * perimeters.
 */

async function expectNoSeriousViolation(page: Page) {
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

/** Paris day, `offset` days from today. */
const day = (offset: number) => new Date(toParisDay().getTime() + offset * 86_400_000);

const inWords = (date: Date) => formatDayInWords(date, toParisDay(), { weekday: true });

/** « Enregistrer quand même », when the seed gives a reason to warn. */
async function acceptWarnings(page: Page, done: () => Promise<void>) {
  const accept = page.getByRole("button", { name: "Enregistrer quand même" });
  await expect(async () => {
    if (await accept.isVisible()) await accept.click();
    await done();
  }).toPass();
}

/** « Ajouter une date » with these people of the list; gives their names. */
async function addDate(page: Page, code: string, on: Date, indexes: number[]) {
  await page.getByRole("button", { name: "Ajouter une date" }).click();
  const dialog = page.getByRole("dialog");
  const option = dialog.getByRole("option", { name: new RegExp(`^${code} — `) });
  await dialog.getByLabel("Formation").selectOption(await option.getAttribute("value"));
  await dialog.getByLabel("Date", { exact: false }).first().fill(isoDay(on));
  await dialog.getByLabel("Lieu (facultatif)").fill("Gymnase (fictif)");
  const names: string[] = [];
  const people = dialog.getByTestId("group-people").locator("label");
  for (const i of indexes) {
    names.push(
      ((await people.nth(i).locator("span.flex-col > span").first().textContent()) ?? "").trim(),
    );
    await people.nth(i).click();
  }
  await expectNoSeriousViolation(page);
  await dialog.getByRole("button", { name: /^Ajouter la date et inscrire/ }).click();
  await acceptWarnings(page, () => expect(dialog).toBeHidden({ timeout: 1000 }));
  return names;
}

test("une date, de sa création à « À inscrire »", async ({ page }, info: TestInfo) => {
  // One training and two people per screen size: both run at the same time.
  const code = isMobileProject(info) ? "FPSC" : "CRB";
  const first = isMobileProject(info) ? 2 : 0;
  const past = formatDate(day(-3));
  const next = formatDate(day(9));
  await loginAs(page, "format");
  await mainNav(page, info).getByRole("link", { name: "Formations" }).click();
  await expect(page).toHaveURL(/\/formations$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Formations");
  await expectNoHorizontalScroll(page);
  await expectNoSeriousViolation(page);

  // A date with two people.
  const names = await addDate(page, code, day(-3), [first, first + 1]);
  const [passed = "", absent = ""] = names;

  // One has it, the other was absent.
  const shown = await chooseDate(page, code, inWords(day(-3)), info);
  await expectNoHorizontalScroll(page);
  await expectNoSeriousViolation(page);
  const result = page.getByRole("dialog", { name: "Valider la formation" });
  const validate = async (name: string, choose: () => Promise<void>) => {
    await shown.getByRole("button", { name: `Valider ${code}, ${name}` }).click();
    await choose();
    await result.getByRole("button", { name: "Enregistrer" }).click();
    await expect(result).toBeHidden();
    await expect(shown.getByRole("button", { name: `Valider ${code}, ${name}` })).toHaveCount(0);
    // The same date is still there, with the focus on it.
    await expect(shown.locator(":focus").or(shown.and(page.locator(":focus")))).toHaveCount(1);
  };
  await validate(passed, async () => {
    await result.getByText("Obtenue", { exact: true }).click();
    await expect(result.getByLabel(/^Date d'obtention/)).toHaveValue(isoDay(day(-3)));
    await expectNoSeriousViolation(page);
  });
  await validate(absent, async () => {
    await result.getByText("Absence", { exact: true }).click();
    await expect(result.getByText("La personne revient dans À inscrire.")).toBeVisible();
  });
  // Nobody waits any more: the results are unfolded, and the date is a past one.
  await expect(shown.getByRole("listitem").filter({ hasText: passed })).toContainText("Obtenue");
  await expect(shown.getByRole("listitem").filter({ hasText: absent })).toContainText("Absence");
  if (isMobileProject(info)) {
    await shown.getByRole("button", { name: "Fermer" }).click();
    await expect(page).toHaveURL(/\/formations$/);
    await expect(page.locator(":focus")).toContainText(code);
  }

  // She waits again: another day.
  await sectionNav(page).getByRole("link", { name: "À inscrire" }).click();
  await expect(page).toHaveURL(/\/formations\/a-inscrire$/);
  const card = page
    .locator("main form")
    .filter({ has: page.getByRole("link", { name: `Voir la fiche de ${absent}` }) })
    .filter({ hasText: `Absence le ${past}` });
  await expect(card).toHaveCount(1);
  await expectNoHorizontalScroll(page);
  await expectNoSeriousViolation(page);
  const row = card.getByRole("listitem").filter({ hasText: `Absence le ${past}` });
  await row.locator("label").first().click();
  await card.getByRole("combobox").selectOption({ label: "Autre date" });
  await card.locator('input[type="date"]').fill(isoDay(day(9)));
  await card.getByRole("button", { name: `Inscrire 1 personne le ${next}` }).click();
  const announced = page
    .getByRole("status")
    .filter({ hasText: `1 personne inscrite le ${next}.` })
    .first();
  await acceptWarnings(page, () => expect(announced).toBeVisible({ timeout: 1000 }));
  await expect(card).toHaveCount(0);

  // That date is cancelled: she waits once more.
  await sectionNav(page).getByRole("link", { name: "Inscriptions" }).click();
  const coming = await chooseDate(page, code, inWords(day(9)), info);
  await expect(coming.getByRole("listitem").filter({ hasText: absent })).toBeVisible();
  // Beside the list: somebody else is registered, then taken off.
  await expect(coming.getByRole("button", { name: "Copier les e-mails" })).toBeVisible();
  await coming.getByRole("searchbox", { name: "Chercher un nom" }).fill(passed);
  await coming.getByRole("button", { name: `Inscrire ${passed}` }).click();
  await acceptWarnings(page, () =>
    expect(coming.getByText(`Inscription enregistrée pour ${passed}.`)).toBeVisible({
      timeout: 1000,
    }),
  );
  const remove = coming.getByRole("button", { name: `Retirer ${passed}` });
  await expect(remove).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoSeriousViolation(page);
  await remove.click();
  const removal = page.getByRole("dialog", { name: "Retirer une personne" });
  await removal.getByLabel(/^Motif/).fill("Empêchement (fictif)");
  await expectNoSeriousViolation(page);
  await removal.getByRole("button", { name: "Retirer une personne" }).click();
  await expect(coming.getByText(`Inscription retirée pour ${passed}.`)).toBeVisible();
  await expect(remove).toHaveCount(0);
  await coming.getByRole("link", { name: `Ouvrir cette date, ${code} du ${next}` }).click();
  // The page of a date keeps its own title.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(new RegExp(`^${code} — `));
  await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Inscriptions");
  await expect(page.getByRole("button", { name: /^Récapitulatif/ })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoSeriousViolation(page);
  await expect(page.getByRole("button", { name: "Annuler cette date" })).toBeVisible();

  await page.goto("/formations");
  const cancelled = await chooseDate(page, code, inWords(day(9)), info);
  await cancelled.getByRole("button", { name: "Cette date est annulée" }).click();
  const reason = page.getByRole("dialog", { name: "Annuler cette date" });
  await expect(reason.getByText("La personne inscrite revient dans À inscrire.")).toBeVisible();
  await reason.getByLabel(/^Motif/).fill("Salle prise (fictif)");
  await reason.getByRole("button", { name: "Annuler cette date" }).click();
  await expect(cancelled.getByText("La date est annulée.")).toBeVisible();
  await expect(cancelled.getByText("Date annulée", { exact: true })).toBeVisible();
  await expect(cancelled.getByText("Salle prise (fictif)")).toBeVisible();
  if (isMobileProject(info)) await cancelled.getByRole("button", { name: "Fermer" }).click();
  await sectionNav(page).getByRole("link", { name: "À inscrire" }).click();
  await expect(
    page
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: `Voir la fiche de ${absent}` }) })
      .filter({ hasText: `Date du ${next} annulée` })
      .first(),
  ).toBeVisible();
});

test("le dernier résultat d'une date, dans « Résultats » : rien ne se perd", async ({
  page,
}, info) => {
  const code = isMobileProject(info) ? "FPSC" : "CRB";
  await loginAs(page, "format");
  await page.goto("/formations?voir=resultats");
  const [name = ""] = await addDate(page, code, day(-5), [isMobileProject(info) ? 7 : 6]);
  const list = page.getByRole("region", { name: "Résultats à saisir" });
  const row = list.getByRole("link", { name: new RegExp(`^${code} .*${inWords(day(-5))}`, "i") });
  await row.click();
  await expect(page).toHaveURL(/voir=resultats&date=/);
  const shown = isMobileProject(info)
    ? page.getByRole("dialog", { name: code, exact: true, includeHidden: true })
    : page.getByRole("region", { name: new RegExp(`^${code} `) });
  await shown.getByRole("button", { name: `Valider ${code}, ${name}` }).click();
  const result = page.getByRole("dialog", { name: "Valider la formation" });
  await result.getByText("Obtenue", { exact: true }).click();
  await result.getByRole("button", { name: "Enregistrer" }).click();

  // The date left the list; it is still shown, with the message and the focus.
  await expect(shown.getByText(`Résultat enregistré pour ${name}.`)).toBeVisible();
  await expect(shown.getByRole("listitem").filter({ hasText: name })).toContainText("Obtenue");
  await expect(row).toHaveCount(0);
  await expect(shown.locator(":focus").or(shown.and(page.locator(":focus")))).toHaveCount(1);
  if (isMobileProject(info)) {
    await shown.getByRole("button", { name: "Fermer" }).click();
    await expect(page).toHaveURL(/\?voir=resultats$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(list.locator(":focus")).toHaveCount(1);
  }
});

test("les compteurs, la liste et le détail, au clavier", async ({ page }, info) => {
  await loginAs(page, "format");
  await page.goto("/formations");
  const cards = page.getByRole("navigation", { name: "Choisir quoi afficher" });
  const rows = (name: string) =>
    page.getByRole("region", { name }).locator("a[href^='/formations?']:visible");
  const coming = cards.getByRole("link", { name: /^À venir/ });
  await coming.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?voir=a-venir$/);
  await expect(coming).toHaveAttribute("aria-current", "true");
  // Read together: another test may add a date meanwhile.
  await expect(async () => {
    const count = Number(/\d+/.exec((await coming.textContent()) ?? "")?.[0]);
    expect(count).toBeGreaterThan(1);
    expect(await rows("Dates à venir").count()).toBe(count);
  }).toPass();

  // A date from the keyboard: beside the list, or in a window that gives the focus back.
  const second = rows("Dates à venir").nth(1);
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?voir=a-venir&date=/);
  if (isMobileProject(info)) {
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\?voir=a-venir$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else {
    await expect(second).toHaveAttribute("aria-current", "true");
    await expectNoSeriousViolation(page);
    const address = page.url();
    await page.reload();
    await expect(page).toHaveURL(address);
    await expect(second).toHaveAttribute("aria-current", "true");
    await second.focus();
  }
  await expect(second).toBeFocused();

  // Chosen again, the counter gives everything back; the third one opens « À inscrire ».
  await coming.click();
  await expect(page.getByRole("region", { name: "Toutes les dates" })).toBeVisible();
  await cards.getByRole("link", { name: /^À inscrire/ }).click();
  await expect(page).toHaveURL(/\/formations\/a-inscrire$/);
});

test("les anciennes adresses mènent aux nouvelles pages", async ({ page }) => {
  await loginAs(page, "format");
  for (const [old, url, tab] of [
    ["/formations/sessions", /\/formations$/, "Inscriptions"],
    [
      "/formations/sessions?inscriptions=recentes",
      /\/formations\?inscriptions=recentes$/,
      "Inscriptions",
    ],
    ["/formations/saisie", /\/formations$/, "Inscriptions"],
    ["/formations/attente", /\/formations\/a-inscrire$/, "À inscrire"],
    ["/formations/referentiel", /\/formations\/referentiel$/, "Référentiel"],
  ] as const) {
    await page.goto(old);
    await expect(page, old).toHaveURL(url);
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText(tab);
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolation(page);
  }
});

test.describe("Formations (bureau)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Écrans de bureau.");
  });

  test("ACTION retrouve une équipe PSE + PSC par l'ancienne adresse et copie ses e-mails", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginAs(page, "action");
    const table = page.getByRole("table", { name: "Annuaire des bénévoles" });
    const total = page.getByRole("status").filter({ hasText: /^\d+ bénévoles?$/ });
    let emails = 0;
    /** Everybody of the list, all pages followed; counts the e-mails shown. */
    const people = async (address: string) => {
      const refs: string[] = [];
      emails = 0;
      let next: string | null = address;
      while (next !== null) {
        await page.goto(next);
        const links = table.locator("a[href^='/benevoles/P-']");
        await expect(links.first()).toBeVisible();
        refs.push(
          ...(await links.evaluateAll((all) =>
            all.map((a) => /P-\d+/.exec(a.getAttribute("href") ?? "")?.[0] ?? ""),
          )),
        );
        emails += await table.locator('a[href^="mailto:"]').count();
        const after = page.getByRole("link", { name: "Page suivante" });
        next = (await after.count()) > 0 ? await after.getAttribute("href") : null;
      }
      return [...new Set(refs)].sort();
    };
    // Read together: another test may add or delete somebody meanwhile.
    await expect(async () => {
      const pse = await people("/benevoles?avec=PSE");
      const psc = await people("/benevoles?avec=PSC");
      const team = await people("/formations/trouver?c1=PSE&c2=PSC");
      // « Trouver » asked for every skill: the people of both lists.
      expect(team).toEqual(pse.filter((ref) => psc.includes(ref)));

      await page.goto("/formations/trouver?c1=PSE&c2=PSC");
      await expect(page).toHaveURL(/\/benevoles\?avec=PSE,PSC$/);
      await expect(total).toHaveText(new RegExp(`^${String(team.length)} bénévoles?$`), {
        timeout: 1000,
      });
      await page.getByRole("button", { name: "Copier les e-mails" }).click();
      await expect(page.getByText(/e-mails? copiés?\./)).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toMatch(/@/);
      expect(copied.split(";")).toHaveLength(emails);
    }).toPass({ timeout: 25_000 });
    await expect(sectionNav(page).locator("a[aria-current='page']")).toHaveText("Annuaire");
    await expectNoSeriousViolation(page);
  });

  test("LASER nomme un CI depuis la fiche", async ({ page }) => {
    await loginAs(page, "laser");
    await page.goto("/benevoles?perimetre=LASER&statut=ACTIVE");
    const href = await page.locator('a[href^="/benevoles/P-"]').first().getAttribute("href");
    expect(href).toMatch(/^\/benevoles\/P-\d+/);
    await page.goto(`${(href ?? "").split("?")[0] ?? ""}?onglet=fonctions`);
    await page.getByRole("button", { name: "Nommer" }).click();
    await expect(page).toHaveURL(/onglet=formations#fonctions$/);
    const dialog = page.getByRole("dialog", { name: "Nommer à une fonction" });
    await dialog
      .getByLabel("Fonction")
      .selectOption({ label: "CI — Chef d'intervention (fonction)" });
    await expectNoSeriousViolation(page);
    await dialog.getByRole("button", { name: "Nommer" }).click();
    // No « autorisée par »: a warning, then « Enregistrer quand même ».
    await expect(dialog.getByTestId("warnings")).toContainText("qui l'a autorisée");
    await dialog.getByRole("button", { name: "Enregistrer quand même" }).click();
    await expect(dialog).toBeHidden();
    const functions = page.getByRole("region", { name: "Fonctions", exact: true });
    const line = functions.getByRole("listitem").filter({ hasText: "Chef d'intervention" });
    await expect(line.first()).toContainText(/Depuis le \d\d\/\d\d\/\d{4}/);
  });

  test("TOPAZE ajoute, modifie puis supprime une formation depuis une case de la matrice", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/benevoles/competences?vue=tableau&categorie=FORMATION_IS");
    const matrix = page.getByTestId("matrix");
    const empty = matrix.getByRole("button", { name: /^[A-Z_]+ : aucune — / }).first();
    const key = await empty.getAttribute("data-cell");
    expect(key).toMatch(/^P-\d+:[A-Z_]+$/);
    const cell = matrix.locator(`[data-cell="${key ?? ""}"]`);
    // While the dialog is open, the page behind it is hidden from assistive
    // technologies (aria-hidden): read the cell's label text instead.
    const cellLabel = cell.locator(".sr-only");
    await cell.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Aucune ligne pour cette formation.")).toBeVisible();
    await expectNoSeriousViolation(page);

    // Add: a pass (warnings accepted if any).
    await dialog.getByLabel("Lieu").fill("Versailles");
    await dialog.getByRole("button", { name: "Ajouter", exact: true }).click();
    const warnings = dialog.getByTestId("warnings");
    const line = dialog.getByTestId("matrix-line");
    await expect(line.or(warnings).first()).toBeVisible();
    if (await warnings.isVisible()) {
      await warnings.getByRole("button", { name: "Enregistrer quand même" }).click();
    }
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Obtenue");
    await expect(line).toContainText("Versailles");
    await expect(cellLabel).toHaveText(/: valide/);

    // Change: the result.
    await line.getByRole("button", { name: /^Modifier la ligne/ }).click();
    await line.getByLabel("Résultat").selectOption("FAILED");
    await line.getByRole("button", { name: "Enregistrer la modification" }).click();
    await expect(line).toContainText("Pas obtenue");
    await expect(cellLabel).toHaveText(/: aucune/);

    // Remove: cancelled with a reason (kept in the history).
    await line.getByRole("button", { name: /^Supprimer la ligne/ }).click();
    const confirm = line.getByRole("button", { name: "Supprimer la ligne", exact: true });
    await confirm.click();
    await expect(line.getByText("Le motif est obligatoire.")).toBeVisible();
    await line.getByLabel("Motif de la suppression").fill("Saisie de test");
    await confirm.click();
    await expect(dialog.getByText("Aucune ligne pour cette formation.")).toBeVisible();
    await dialog.getByRole("button", { name: "Fermer" }).last().click();
    await expect(dialog).toBeHidden();
    await expect(cell).toHaveAccessibleName(/: aucune — /);
  });

  test("ACTION corrige la matrice comme TOPAZE", async ({ page }) => {
    await loginAs(page, "action");
    await page.goto("/benevoles/competences?vue=tableau");
    const matrix = page.getByTestId("matrix");
    const cells = await matrix.locator("td").count();
    expect(cells).toBeGreaterThan(0);
    await expect(matrix.locator("td").getByRole("button")).toHaveCount(cells);
    const first = matrix.locator("td").first().getByRole("button");
    await expect(first).toHaveAccessibleName(/^[A-Z_]+ : /);
    await first.click();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Ajouter", exact: true }),
    ).toBeVisible();
  });
});
