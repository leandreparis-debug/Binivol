import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { isMobileProject, loginAs, openAddTodo, sectionNav } from "./helpers";

/*
 * The tasks of « Aujourd'hui »: « Ajouter » on a phone, check and undo, a task
 * confided and a task shared between two accounts, a project with a comment,
 * a member removed (the project stays open to her), a person link, the keyboard. Every test types its
 * own titles (a unique suffix), so they never step on each other's data.
 */

const unique = () => Math.random().toString(36).slice(2, 7);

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

async function asUser(browser: Browser, key: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, key);
  return page;
}

async function quickAdd(page: Page, text: string) {
  const dialog = await openAddTodo(page);
  await dialog.getByLabel("Quoi ?").fill(text);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
}

const row = (page: Page, title: string) =>
  page.getByTestId("todo-row").filter({ hasText: title }).first();

/** A task due by Sunday: a line of « Ma liste » with its own button. */
const line = (page: Page, title: string) =>
  page.getByTestId("today-line").filter({ hasText: title });

const unfoldLater = (page: Page) =>
  page.locator("summary", { hasText: "Plus tard et sans date" }).click();

test.describe("Mes tâches (téléphone 390 px)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!isMobileProject(testInfo), "Parcours téléphone.");
  });

  test("ajout rapide avec « demain » montré avant validation, puis « aujourd'hui », terminer et annuler", async ({
    page,
  }) => {
    await loginAs(page, "laser");
    await page.goto("/");
    const title = `Acheter des piles ${unique()}`;
    const dialog = await openAddTodo(page);
    const input = dialog.getByLabel("Quoi ?");
    await input.fill(`${title} demain`);
    // The due day is shown, removable, before the task is saved.
    await expect(dialog.getByRole("button", { name: "Demain", pressed: true })).toBeVisible();
    // The 16 px field keeps iOS from zooming.
    expect(await input.evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
    await expectNoSeriousViolation(page);
    // Tomorrow may be after Sunday: today is always a line.
    await input.fill(`${title} aujourd'hui`);
    await expect(dialog.getByRole("button", { name: "Aujourd'hui", pressed: true })).toBeVisible();
    await input.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Tâche ajoutée à ta liste.")).toBeVisible();
    await expect(line(page, title)).toBeVisible();
    await expect(line(page, title)).not.toContainText("aujourd'hui");

    const finish = page.getByRole("button", { name: `Terminer : ${title}` });
    const box = await finish.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await finish.click();
    const toast = page.getByRole("status").filter({ hasText: "Tâche terminée." });
    await expect(toast).toBeVisible();
    await expect(line(page, title)).toHaveCount(0);
    await toast.getByRole("button", { name: "Annuler" }).click();
    await expect(finish).toBeFocused();
    await expectNoSeriousViolation(page);
  });
});

test.describe("Mes tâches (bureau)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Parcours de bureau.");
  });

  test("une tâche confiée à un autre responsable arrive dans sa liste", async ({
    page,
    browser,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/");
    const title = `Préparer le planning ${unique()}`;
    await quickAdd(page, `${title} @Sacha`);
    await sectionNav(page).getByRole("link", { name: "Confiées" }).click();
    await expect(row(page, title)).toBeVisible();

    const laser = await asUser(browser, "laser");
    await laser.goto("/");
    await unfoldLater(laser);
    await expect(row(laser, title)).toContainText("Confiée par Alex Démo");
    await laser.getByTestId("bell").click();
    await expect(
      laser.getByRole("menu").getByText("Alex Démo t'a confié une tâche").first(),
    ).toBeVisible();
  });

  test("une tâche en cours de saisie survit au changement d'onglet, puis le champ se vide", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/");
    const title = `Commander des couvertures ${unique()}`;
    let dialog = await openAddTodo(page);
    await dialog.getByLabel("Quoi ?").fill(title);
    await dialog.getByLabel("Projet").selectOption({ label: "Forum des associations" });
    const tab = (name: string) => sectionNav(page).getByRole("link", { name, exact: true });
    const stillThere = async () => {
      dialog = await openAddTodo(page);
      await expect(dialog.getByLabel("Quoi ?")).toHaveValue(title);
      await expect(dialog.getByLabel("Projet").locator("option:checked")).toHaveText(
        "Forum des associations",
      );
    };
    for (const [name, url] of [
      ["Confiées", /\/confiees$/],
      ["Projets", /\/projets$/],
    ] as const) {
      await page.keyboard.press("Escape");
      await tab(name).click();
      await expect(page).toHaveURL(url);
      await stillThere();
    }
    await page.keyboard.press("Escape");
    await page
      .getByRole("main")
      .getByRole("link", { name: /Forum des associations/ })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Forum des associations");
    await stillThere();

    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(row(page, title)).toBeVisible();
    for (const name of ["Ma liste", "Confiées", "Projets"]) {
      await tab(name).click();
      await expect(tab(name)).toHaveAttribute("aria-current", "page");
      dialog = await openAddTodo(page);
      await expect(dialog.getByLabel("Quoi ?")).toHaveValue("");
      await expect(dialog.getByLabel("Projet")).toHaveValue("");
      await page.keyboard.press("Escape");
    }
  });

  test("dans le panneau : reporter à demain, puis confier ; la tâche passe dans Confiées", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/");
    const title = `Réserver le minibus ${unique()}`;
    await quickAdd(page, `${title} aujourd'hui`);
    await line(page, title).getByRole("link", { name: title }).click();
    const panel = page.getByRole("dialog", { name: title });
    await panel.getByRole("button", { name: "Reporter à demain" }).click();
    await expect(panel.getByText("Tâche reportée à demain.")).toBeVisible();
    await panel.getByRole("button", { name: "Confier", exact: true }).click();
    await expectNoSeriousViolation(page);
    await panel
      .getByRole("group", { name: "Confier à" })
      .getByRole("button", { name: "Camille Démo" })
      .click();
    await expect(panel.getByText("Tâche confiée à Camille Démo.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(line(page, title)).toHaveCount(0);
    await expect(row(page, title)).toHaveCount(0);
    await sectionNav(page).getByRole("link", { name: "Confiées" }).click();
    await expect(row(page, title)).toContainText("Camille Démo, pour");
    await expect(row(page, title)).toContainText("En cours");
  });

  test("les anciennes adresses mènent aux nouvelles", async ({ page }) => {
    await loginAs(page, "topaze");
    for (const [from, to] of [
      ["/a-faire", /:\d+\/$/],
      ["/a-faire?projet=seed_tp_forum", /\/projets\/seed_tp_forum\?membre=[^&]+$/],
      ["/a-faire/confiees", /:\d+\/confiees$/],
      ["/a-faire/projets", /:\d+\/projets$/],
      ["/a-faire/projets/seed_tp_forum", /:\d+\/projets\/seed_tp_forum$/],
      ["/rappels", /:\d+\/$/],
      ["/alertes", /:\d+\/$/],
      ["/alertes?regle=B3_DUE", /\/\?voir=corriger&pour=tous&regle=B3_DUE$/],
    ] as const) {
      await page.goto(from);
      await expect(page, from).toHaveURL(to);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("la confirmation s'affiche au-dessus du menu bas, sans le toucher", async ({ page }) => {
    await loginAs(page, "laser");
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto("/");
      const title = `Vérifier la confirmation ${unique()}`;
      await quickAdd(page, `${title} aujourd'hui`);
      await page.getByRole("button", { name: `Terminer : ${title}` }).click();
      const toast = page.getByRole("status").filter({ hasText: "Tâche terminée." });
      await expect(toast).toBeVisible();
      const box = await toast.boundingBox();
      const bottom = (box?.y ?? Infinity) + (box?.height ?? 0);
      const bar = page.getByTestId("bottom-nav");
      if (viewport.width < 1024) {
        const barTop = (await bar.boundingBox())?.y ?? 0;
        expect(bottom, `${String(viewport.width)} px`).toBeLessThan(barTop);
        // Close to the bar, not lost in the middle of the page.
        expect(barTop - bottom).toBeLessThan(40);
      } else {
        await expect(bar).toBeHidden();
        expect(viewport.height - bottom).toBe(24);
      }
    }
  });

  test("une tâche partagée cochée par l'un est vue faite par l'autre", async ({
    page,
    browser,
  }) => {
    await loginAs(page, "topaze");
    await page.goto("/");
    const title = `Inventaire partagé ${unique()}`;
    await quickAdd(page, `${title} @Camille @Noa`);

    const action = await asUser(browser, "action");
    await action.goto("/");
    await unfoldLater(action);
    await action.getByRole("checkbox", { name: `Terminer : ${title}` }).click();
    await expect(action.getByRole("status").filter({ hasText: "Tâche terminée." })).toBeVisible();

    const format = await asUser(browser, "format");
    await format.goto("/");
    await format.getByText("Terminées").click();
    await expect(format.getByRole("checkbox", { name: `Rouvrir : ${title}` })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  test("un projet à deux, un commentaire, puis le membre retiré le voit toujours", async ({
    page,
    browser,
  }) => {
    const suffix = unique();
    const name = `Projet ${suffix}`;
    await loginAs(page, "topaze");
    await page.goto("/projets");
    await page.getByRole("button", { name: "Nouveau projet" }).click();
    const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialog.getByLabel("Nom").fill(name);
    await dialog.getByText("Camille Démo", { exact: true }).click();
    await expect(dialog.getByLabel("Camille Démo")).toBeChecked();
    await dialog.getByRole("button", { name: "Créer le projet" }).click();
    // A project keeps its own title: the only h1 of the page.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    const projectUrl = page.url();

    const title = `Tâche du projet ${suffix}`;
    await quickAdd(page, `${title} #projet${suffix}`);
    await expect(row(page, title)).toBeVisible();
    await row(page, title).getByRole("link", { name: title }).click();
    const panel = page.getByRole("dialog", { name: title });
    await panel.getByLabel("Ajouter un commentaire").fill("On en parle jeudi.");
    await panel.getByRole("button", { name: "Commenter" }).click();
    await expect(panel.getByText("On en parle jeudi.")).toBeVisible();
    await page.keyboard.press("Escape");

    const action = await asUser(browser, "action");
    await action.goto(projectUrl);
    await row(action, title).getByRole("link", { name: title }).click();
    await expect(action.getByRole("dialog", { name: title })).toContainText("On en parle jeudi.");

    await page.goto(projectUrl);
    await page.getByRole("button", { name: "Retirer Camille Démo du projet" }).click();
    const confirm = page.getByRole("dialog", { name: "Retirer Camille Démo du projet ?" });
    await expectNoSeriousViolation(page);
    await confirm.getByRole("button", { name: "Retirer du projet" }).click();
    await expect(page.getByRole("button", { name: "Retirer Camille Démo du projet" })).toHaveCount(
      0,
    );
    // No longer a member: still open, but listed under « Autres projets ».
    await action.goto(projectUrl);
    await expect(action.getByRole("heading", { level: 1 })).toHaveText(name);
    await action.goto("/projets");
    await expect(
      action.getByRole("region", { name: "Autres projets" }).getByRole("link", { name }),
    ).toBeVisible();
  });

  test("la fiche liée à une tâche s'ouvre pour chaque responsable qui voit la tâche", async ({
    page,
  }) => {
    // Seed: DIAMANT linked a candidate and shared the task with ACTION.
    for (const key of ["action", "sans-fonction"]) {
      await page.context().clearCookies();
      await loginAs(page, key);
      await page.goto("/a-faire?tache=seed_todo_hidden_person");
      const panel = page.getByRole("dialog", { name: "Proposer une date de rencontre" });
      const link = panel.locator('a[href^="/benevoles/P-"]');
      await expect(link).toBeVisible();
      await expect(panel).not.toContainText("Personne non accessible");
      const name = await link.innerText();
      await link.click();
      await expect(page).toHaveURL(/\/benevoles\/P-\d+$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    }
  });

  test("navigation clavier : ajouter, déplacer, cocher, terminer une ligne", async ({ page }) => {
    await loginAs(page, "format-gp");
    await page.goto("/");
    const first = `Clavier A ${unique()}`;
    const second = `Clavier B ${unique()}`;
    const add = page.getByRole("button", { name: "Ajouter", exact: true });
    const dialog = page.getByRole("dialog", { name: "Nouvelle tâche" });
    for (const title of [first, second]) {
      await add.focus();
      await page.keyboard.press("Enter");
      await expect(dialog.getByLabel("Quoi ?")).toBeFocused();
      await page.keyboard.type(title);
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(add).toBeFocused();
    }
    await page.locator("summary", { hasText: "Plus tard et sans date" }).focus();
    await page.keyboard.press("Enter");
    await expect(row(page, first)).toBeVisible();
    await expect(row(page, second)).toBeVisible();

    // B goes one step down with the keyboard (the « … » menu, « Descendre »).
    const indexOf = async (title: string) =>
      (await page.getByTestId("todo-row").allTextContents()).findIndex((t) => t.includes(title));
    const before = await indexOf(second);
    const menuButton = page.getByRole("button", { name: `Déplacer : ${second}` });
    await menuButton.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Descendre" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => indexOf(second)).toBe(before + 1);
    // The menu gives the focus back to its button: only then does the keyboard go on.
    await expect(menuButton).toBeFocused();

    await page.getByRole("checkbox", { name: `Terminer : ${first}` }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("status").filter({ hasText: "Tâche terminée." })).toBeVisible();
    await expectNoSeriousViolation(page);

    // A line of today: done from the keyboard, the focus goes on to another line.
    const third = `Clavier C ${unique()}`;
    const fourth = `Clavier D ${unique()}`;
    await quickAdd(page, `${third} aujourd'hui`);
    await quickAdd(page, `${fourth} aujourd'hui`);
    await expect(line(page, fourth)).toBeVisible();
    await page.getByRole("button", { name: `Terminer : ${third}` }).focus();
    await page.keyboard.press("Enter");
    await expect(line(page, third)).toHaveCount(0);
    await expect(page.locator("[data-line-action]:focus")).toHaveCount(1);
  });
});
