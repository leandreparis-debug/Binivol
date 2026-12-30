import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { Profile } from "../src/generated/prisma/enums";
import { seedUserEmail, USERS } from "../prisma/seed/index";

/** Fails when the document is wider than the viewport. */
export async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, "scrollWidth must not exceed the viewport").toBeLessThanOrEqual(innerWidth);
}

export interface DemoAccount {
  key: string;
  name: string;
  email: string;
  profiles: Profile[];
}

/** The synthetic accounts of the seed: one per function, one with two, one without any. */
export const DEMO_ACCOUNTS: DemoAccount[] = USERS.map((u) => ({
  ...u,
  email: seedUserEmail(u.key),
}));

export function demoAccount(key: string): DemoAccount {
  const account = DEMO_ACCOUNTS.find((a) => a.key === key);
  if (!account) throw new Error(`Compte de démonstration inconnu : ${key}`);
  return account;
}

/** Signs in with a demo account from /connexion. */
export async function loginAs(page: Page, key = "topaze"): Promise<DemoAccount> {
  const account = demoAccount(key);
  await page.goto("/connexion");
  const escaped = account.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page.getByRole("button", { name: new RegExp(escaped) }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/connexion"));
  return account;
}

export const isMobileProject = (testInfo: TestInfo) => testInfo.project.name.includes("mobile");

/** The main navigation of the current viewport (header from 1024 px, floating bar below). */
export function mainNav(page: Page, testInfo: TestInfo) {
  return isMobileProject(testInfo)
    ? page.getByRole("navigation", { name: "Navigation principale (mobile)" })
    : page
        .getByRole("navigation", { name: "Navigation principale", exact: true })
        .locator("visible=true")
        .first();
}

/** The tabs of the open section, at the top of the page. */
export function sectionNav(page: Page) {
  return page.getByRole("navigation", { name: "Dans cette rubrique" });
}

/** « Inscriptions »: chooses the date `text` of a training; its people are beside the list, or in a window. */
export async function chooseDate(page: Page, code: string, text: string, info: TestInfo) {
  await page
    .getByRole("region", { name: "Toutes les dates" })
    .getByRole("link", { name: new RegExp(`^${code} .*${text}`, "i") })
    .click();
  await expect(page).toHaveURL(/[?&]date=/);
  const shown = isMobileProject(info)
    ? page.getByRole("dialog", { name: code, exact: true, includeHidden: true })
    : page.getByRole("region", { name: new RegExp(`^${code} `) });
  await expect(shown).toContainText(text, { ignoreCase: true });
  return shown;
}

/**
 * `items` holds as many as `figure`, placed before it on the page, says. Both
 * are read in one go: a test running beside this one may add or remove some
 * between two pages, never within one.
 */
export async function expectAsManyAs(figure: Locator, items: Locator, atLeast = 1) {
  await expect(figure).toHaveCount(1);
  await expect
    .poll(async () => {
      const [said, ...listed] = await figure.or(items).allTextContents();
      const count = Number(/\d+/.exec(said ?? "")?.[0]);
      if (count === listed.length && count >= atLeast) return "same";
      return `${String(count)} said, ${String(listed.length)} listed, at least ${String(atLeast)}`;
    })
    .toBe("same");
}

/** The dialog « Nouvelle tâche », opened by « Ajouter ». */
export async function openAddTodo(page: Page) {
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle tâche" });
  await expect(dialog.getByLabel("Quoi ?")).toBeFocused();
  return dialog;
}

/** Opens « Toutes les actions » of a person page, then one of its forms. */
export async function openAction(page: Page, name: string) {
  await page.getByRole("button", { name: "Toutes les actions" }).click();
  await page.getByRole("dialog").getByRole("button", { name }).click();
}
