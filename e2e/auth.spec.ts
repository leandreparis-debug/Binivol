import { expect, test } from "@playwright/test";
import {
  DEMO_ACCOUNTS,
  expectNoHorizontalScroll,
  isMobileProject,
  loginAs,
  mainNav,
} from "./helpers";

test.describe("Connexion", () => {
  test("la page de connexion présente l'identifiant, le mot de passe, le mode démonstration et la mention C3", async ({
    page,
  }) => {
    await page.goto("/connexion");
    await expect(page.getByRole("heading", { level: 1, name: "Connexion" })).toBeVisible();
    await expect(
      page.getByText("Espace réservé aux responsables de l'unité locale de Versailles."),
    ).toBeVisible();
    await expect(page.getByLabel(/^Identifiant( \*)?$/)).toBeVisible();
    await expect(page.getByLabel(/^Mot de passe( \*)?$/)).toHaveAttribute("type", "password");
    await expect(page.getByRole("button", { name: "Se connecter" })).toBeVisible();
    await expect(page.getByText(/Google/)).toHaveCount(0);
    await expect(page.getByTestId("demo-banner")).toHaveText("Mode démonstration");
    const demoList = page.getByRole("list", { name: "Comptes de démonstration" });
    for (const account of DEMO_ACCOUNTS) await expect(demoList).toContainText(account.email);
    await expect(demoList.getByRole("listitem").filter({ hasText: "sans-fonction" })).toContainText(
      "Aucune fonction",
    );
    await expect(page.getByText("Données confidentielles (C3)")).toBeVisible();
  });
});

test("le mot de passe s'affiche, et la page tient sur un petit téléphone", async ({ page }) => {
  await page.goto("/connexion");
  const password = page.getByLabel(/^Mot de passe( \*)?$/);
  await password.fill("phrase fictive");
  await page.getByRole("button", { name: "Afficher le mot de passe" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Masquer le mot de passe" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveValue("phrase fictive");
  // The room left by an open keyboard: the field being typed and the button can be reached.
  await page.setViewportSize({ width: 320, height: 360 });
  await expectNoHorizontalScroll(page);
  await password.focus();
  await expect(password).toBeInViewport({ ratio: 1 });
  const send = page.getByRole("button", { name: "Se connecter" });
  await send.scrollIntoViewIfNeeded();
  await expect(send).toBeInViewport({ ratio: 1 });
});

for (const [reason, message] of [
  ["bad_credentials", "Identifiant ou mot de passe incorrect."],
  ["unknown", "Ce compte n'a pas encore accès à Binivole. Demande-le à un responsable."],
  ["inactive", "Ce compte est désactivé. Contacte un responsable."],
] as const) {
  test(`/connexion affiche le refus « ${reason} » en clair`, async ({ page }) => {
    await page.goto(`/connexion?error=${reason}`);
    await expect(page.getByTestId("signin-error")).toHaveText(message);
  });
}

test.describe("Chaque compte de démonstration", () => {
  for (const account of DEMO_ACCOUNTS) {
    test(`${account.name} (${account.profiles.join(" + ") || "sans fonction"}) : le même menu pour tous, ses fonctions dans /moi`, async ({
      page,
    }, testInfo) => {
      await loginAs(page, account.key);
      const nav = mainNav(page, testInfo);
      // A menu entry may carry a badge (overdue follow-ups on « Parcours »).
      await expect(nav.getByRole("link")).toHaveText([
        /Aujourd'hui/,
        /Bénévoles/,
        /Parcours/,
        /Formations/,
        /Chiffres/,
      ]);

      await page.goto("/moi");
      await expect(page.getByRole("heading", { name: "Tes fonctions" })).toBeVisible();
      const functions = page.getByRole("list", { name: "Tes fonctions" });
      if (account.profiles.length === 0) {
        await expect(page.getByText("Aucune fonction pour l'instant.")).toBeVisible();
        await expect(functions).toHaveCount(0);
      } else {
        for (const profile of account.profiles) {
          await expect(functions).toContainText(profile.replace("_", " "));
        }
      }

      const admin = await page.goto("/admin/comptes");
      expect(admin?.status()).toBe(200);
    });
  }
});

test("la déconnexion ferme la session", async ({ page }) => {
  await loginAs(page, "laser");
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await page.getByRole("menuitem", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/connexion$/);
  await page.goto("/moi");
  await expect(page).toHaveURL(/\/connexion$/);
});

test.describe("Gestion des comptes", () => {
  test.beforeEach(({ browserName }, testInfo) => {
    test.skip(
      isMobileProject(testInfo) || browserName !== "chromium",
      "Crée et modifie de vrais comptes en base : exécuté une seule fois, sur le projet bureau.",
    );
  });

  test("ajoute un compte, change ses fonctions, le désactive puis le réactive", async ({
    page,
  }) => {
    const email = `e2e.${Date.now()}@binivol.test`;
    await loginAs(page, "topaze");
    await page.goto("/admin/comptes");

    await page.getByLabel("Adresse e-mail").fill(email);
    await page.getByLabel("Nom affiché").fill("Compte E2E fictif");
    const newForm = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Inviter" }) });
    await newForm.getByText("ACTION", { exact: true }).click();
    await page.getByRole("button", { name: "Inviter" }).click();
    await expect(newForm.getByRole("status")).toContainText(`Compte ${email} créé.`);

    const row = page.locator(`[data-testid="account-row"][data-email="${email}"]`);
    await expect(row).toContainText("Compte E2E fictif");
    await row.getByText("LASER", { exact: true }).click();
    await row.getByRole("button", { name: "Enregistrer les fonctions" }).click();
    await expect(row.getByRole("status")).toHaveText("Fonctions enregistrées.");
    await expect(row.locator("span", { hasText: /^LASER$/ }).first()).toBeVisible();

    await row.getByRole("button", { name: "Désactiver" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Désactiver le compte" }).click();
    await expect(row.getByRole("status")).toHaveText(
      "Compte désactivé, ses sessions sont fermées.",
    );
    await expect(row).toContainText("Désactivé");
    await row.getByRole("button", { name: "Réactiver" }).click();
    await expect(row).toContainText("Actif");
  });

  test("refuse un identifiant invalide et protège son propre compte", async ({ page }) => {
    await loginAs(page, "topaze");
    await page.goto("/admin/comptes");
    await page.getByLabel("Adresse e-mail").fill("quelquun@exemple.org");
    const newForm = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Inviter" }) });
    await newForm.getByLabel("Identifiant (facultatif)").fill("Pas Valide!");
    await newForm.getByText("ACTION", { exact: true }).click();
    await page.getByRole("button", { name: "Inviter" }).click();
    await expect(newForm.getByRole("alert")).toContainText("Identifiant invalide");

    const self = page.locator('[data-testid="account-row"][data-email="demo.topaze@binivol.test"]');
    await self.getByRole("button", { name: "Désactiver" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Désactiver le compte" }).click();
    await expect(self.getByRole("alert")).toHaveText(
      "Tu ne peux pas désactiver ton propre compte.",
    );
  });
});
