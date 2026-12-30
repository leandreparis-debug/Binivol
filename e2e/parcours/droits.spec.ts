import { expect, test, type Page } from "@playwright/test";
import { DEMO_ACCOUNTS, isMobileProject, loginAs } from "../helpers";

/*
 * Equal rights (ADR-074): every active account opens everything, with one
 * function, two or none. What still refuses: no session, a deactivated
 * account, and the private task of somebody else.
 */

const PAGES = [
  "/parcours/candidats",
  "/parcours/stagiaires",
  "/formations",
  "/formations/a-inscrire",
  "/benevoles/suivi",
  "/benevoles/competences",
  "/benevoles/missions",
  "/confiees",
  "/projets",
  "/admin/comptes",
  "/admin/reglages",
  "/admin/purge",
  "/admin/journaux",
] as const;

const unique = () => Math.random().toString(36).slice(2, 8);

async function status(page: Page, path: string): Promise<number> {
  const response = await page.goto(path);
  return response?.status() ?? 0;
}

/** Page of the first candidate of the directory, without its query. */
async function firstCandidate(page: Page): Promise<string> {
  await page.goto("/benevoles?statut=CANDIDATE");
  const href = await page.locator('a[href^="/benevoles/P-"]').first().getAttribute("href");
  const path = (href ?? "").split("?")[0] ?? "";
  expect(path).toMatch(/^\/benevoles\/P-\d+$/);
  return path;
}

test.describe("Mêmes droits pour tous", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(isMobileProject(testInfo), "Mêmes règles sur mobile : vérifiées une fois.");
  });

  for (const { key, profiles } of DEMO_ACCOUNTS) {
    test(`${key} (${profiles.join(" + ") || "sans fonction"}) ouvre toutes les pages et la fiche d'un candidat`, async ({
      page,
    }) => {
      await loginAs(page, key);
      for (const path of PAGES) {
        expect(await status(page, path), `${key} ${path}`).toBe(200);
        await expect(page).toHaveURL(new RegExp(`${path}$`));
      }
      const candidate = await firstCandidate(page);
      expect(await status(page, candidate), `${key} candidat`).toBe(200);
      const tabs = page.getByRole("navigation", { name: "Sections de la fiche" });
      await expect(tabs.getByRole("link")).toHaveText([
        "Aperçu",
        "Formations",
        "Activité",
        "Dossier",
      ]);
    });
  }

  test("sans session, chaque page et la fiche d'un candidat mènent à la connexion", async ({
    page,
  }) => {
    await loginAs(page, "topaze");
    const candidate = await firstCandidate(page);
    await page.context().clearCookies();
    for (const path of [...PAGES, candidate]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/connexion$/);
    }
  });

  test("un compte désactivé pendant sa session est renvoyé à la connexion à la page suivante", async ({
    page,
    browser,
  }) => {
    const email = `e2e.droits.${unique()}@binivol.test`;
    await loginAs(page, "topaze");
    await page.goto("/admin/comptes");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Inviter" }) });
    // Invited without any function: the account opens everything at once.
    await form.getByLabel("Adresse e-mail").fill(email);
    await form.getByLabel("Nom affiché").fill("Compte fictif sans fonction");
    await form.getByRole("button", { name: "Inviter" }).click();
    await expect(form.getByRole("status")).toContainText(`Compte ${email} créé.`);

    const context = await browser.newContext();
    const guest = await context.newPage();
    await guest.goto("/connexion");
    await guest.getByRole("button", { name: email }).click();
    await guest.waitForURL((url) => !url.pathname.startsWith("/connexion"));
    expect(await status(guest, "/admin/journaux")).toBe(200);
    await expect(guest).toHaveURL(/\/admin\/journaux$/);

    const row = page.locator(`[data-testid="account-row"][data-email="${email}"]`);
    await row.getByRole("button", { name: "Désactiver" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Désactiver le compte" }).click();
    await expect(row.getByRole("status")).toHaveText(
      "Compte désactivé, ses sessions sont fermées.",
    );

    for (const path of ["/benevoles", "/admin/journaux"]) {
      await guest.goto(path);
      await expect(guest).toHaveURL(/\/connexion$/);
    }
    await expect(guest.getByRole("button", { name: email })).toHaveCount(0);
    await context.close();
  });

  test("la tâche privée d'un autre est introuvable, par son adresse comme sur la fiche de la personne", async ({
    page,
    browser,
  }) => {
    const title = `Tâche privée ${unique()}`;
    await loginAs(page, "laser");
    const candidate = `${await firstCandidate(page)}?onglet=apercu`;
    await page.goto(candidate);
    await page.getByRole("link", { name: "Ajouter une tâche" }).click();
    await expect(page).toHaveURL(/\/\?personne=/);
    // The person is loaded after the page: a task sent before her chip shows is not linked to her.
    await expect(page.getByText(/^Lié à : /)).toBeVisible();
    const input = page.getByLabel("Quoi ?");
    await input.fill(title);
    await input.press("Enter");
    await page.locator("summary", { hasText: "Plus tard et sans date" }).click();
    await expect(page.getByTestId("todo-row").filter({ hasText: title })).toBeVisible();
    // Her own list and the person's page show it to her.
    await page.goto(candidate);
    const link = page.getByRole("link", { name: title });
    await expect(link).toBeVisible();
    const address = (await link.getAttribute("href")) ?? "";
    expect(address).toMatch(/^\/\?tache=/);
    await page.goto(address);
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();

    for (const key of ["topaze", "sans-fonction"]) {
      const context = await browser.newContext();
      const other = await context.newPage();
      // What the server action answers, read on the way: the page hides the reason.
      const answers: string[] = [];
      await other.route(/\/\?tache=/, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const response = await route.fetch();
        const body = await response.body();
        answers.push(body.toString("utf8"));
        await route.fulfill({ response, body });
      });
      await loginAs(other, key);
      await other.goto(candidate);
      await expect(other.getByRole("heading", { name: "Tâches liées" })).toBeVisible();
      await expect(other.getByRole("link", { name: title })).toHaveCount(0);
      // Same answer as a task that does not exist.
      for (const url of [address, "/?tache=tache-inconnue"]) {
        answers.length = 0;
        await other.goto(url);
        await expect
          .poll(() => answers.join("\n"), { message: `${key} ${url}` })
          .toContain('{"ok":false,"error":"Tâche introuvable.","code":"NOT_FOUND"}');
        expect(answers.join("\n")).not.toContain(title);
        await expect(other.getByRole("dialog", { name: "Tâche", exact: true })).toContainText(
          "Cette tâche n'est pas accessible.",
        );
      }
      await expect(other.getByText(title)).toHaveCount(0);
      await context.close();
    }
  });
});
