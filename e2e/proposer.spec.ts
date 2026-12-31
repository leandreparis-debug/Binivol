import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { toParisDay } from "../src/lib/dates";
import { isoDay } from "../src/lib/todos";
import { expectNoHorizontalScroll, loginAs } from "./helpers";

/* ADR-104: from the directory to the message, then to the journal of a person. */

test("proposer des dates à ceux qui n'ont pas une formation, et le noter", async ({
  page,
}, info) => {
  await loginAs(page, "action");
  await page.goto("/benevoles?statut=ACTIVE&sans=GQS");
  await page.getByRole("link", { name: "Proposer des dates" }).filter({ visible: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proposer des dates");

  // One person only: the journals of the seed stay readable.
  await page.getByText("Voir et choisir les personnes").click();
  await page.getByRole("button", { name: "Tout décocher" }).click();
  const first = page
    .locator("main label")
    .filter({ has: page.getByRole("checkbox") })
    .first();
  await first.click();
  const name = (await first.innerText()).split("\n")[0] ?? "";

  // Another day on each screen size: the same line is noted once a day.
  const offset = info.project.name.includes("mobile") ? 20 : 30;
  const on = isoDay(new Date(toParisDay().getTime() + offset * 86_400_000));
  const row = page.getByRole("group", { name: "Date 1" });
  await row.getByLabel("Jour", { exact: false }).first().fill(on);
  await row.getByLabel("Début").fill("09:00");
  await row.getByLabel("Lieu").fill("Local (fictif)");
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    /à partir de 9 h, lieu : Local \(fictif\)/,
  );
  await expectNoHorizontalScroll(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  await page.getByRole("button", { name: "C'est envoyé, noter sur la fiche" }).click();
  await expect(page.getByText("Noté dans le journal de 1 personne.")).toBeVisible();

  await page.goto(`/benevoles?q=${encodeURIComponent(name)}`);
  // The list holds a table and cards: only one of them shows.
  const href = await page.locator('a[href^="/benevoles/P-"]:visible').first().getAttribute("href");
  await page.goto(`${(href ?? "").split("?")[0] ?? ""}?onglet=formations`);
  const [year, month, dayOfMonth] = on.split("-");
  await expect(page.getByRole("region", { name: "Dates proposées" })).toContainText(
    `GQS : ${String(dayOfMonth)}/${String(month)}/${String(year)}.`,
  );
});
