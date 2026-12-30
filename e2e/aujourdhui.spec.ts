import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { insert, isoIn, lateCandidate, lateTask, query, somebody, unique } from "./facts";
import { expectNoHorizontalScroll, isMobileProject, loginAs, mainNav, sectionNav } from "./helpers";

/*
 * Lot 8: each kind of line settled by its button, the counter and the badge
 * always equal. Each test writes its own facts, late since yesterday, about
 * fictitious people of its own. Runs late: it adds people.
 */

const line = (page: Page, title: string) =>
  page.getByTestId("today-line").filter({ hasText: title });
const act = (page: Page, label: string, title: string) =>
  line(page, title).getByRole("button", { name: `${label} : ${title}` });
const cards = (page: Page) => page.getByRole("navigation", { name: "Choisir quoi afficher" });

/** The badge of the menu, 0 without any. */
async function badge(page: Page, info: TestInfo) {
  const text = await mainNav(page, info)
    .getByRole("link", { name: /^Aujourd'hui/ })
    .textContent();
  return Number(/(\d+) choses? en retard/.exec(text ?? "")?.[1] ?? 0);
}
/** Late lines on screen = counter = badge. */
async function expectSame(page: Page, info: TestInfo) {
  await expect(async () => {
    const card = await cards(page)
      .getByRole("link", { name: /^En retard/ })
      .textContent();
    const counter = Number(/En retard\s*(\d+)/.exec(card ?? "")?.[1]);
    const late = await page
      .getByRole("region", { name: "En retard" })
      .getByTestId("today-line")
      .count();
    expect(counter).toBe(late);
    expect(await badge(page, info)).toBe(late);
  }).toPass({ timeout: 10_000 });
}

test("chaque bouton règle sa ligne ; compteur et pastille suivent, d'un onglet à l'autre aussi", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const task = await lateTask("topaze");
  const met = await somebody("Pénélope");
  await insert("follow_ups", { person_id: met.id, kind: "ANNUAL", scheduled_at: isoIn(-1) });
  const candidate = await lateCandidate();
  const passed = await somebody("Régine");
  const [psc] = await query<{ id: string }>("SELECT id FROM reference_items WHERE code = 'PSC'");
  await insert("training_records", {
    person_id: passed.id,
    reference_id: psc?.id,
    result: "REGISTERED",
    // A day of its own, not shared with another date.
    date: isoIn(isMobileProject(info) ? -13 : -11),
  });
  const trainee = await somebody("Gaspard");
  await insert("trainee_tracks", {
    person_id: trainee.id,
    started_on: isoIn(-30),
    gear_planned_on: isoIn(-1),
  });
  const present = await somebody("Marius");
  const mission = `Poste ${unique()}`;
  const missionId = await insert("missions", {
    type: "POSTE",
    name: mission,
    date: isoIn(-1),
    duration_minutes: 240,
  });
  await insert("mission_attendances", { mission_id: missionId, person_id: present.id });

  await loginAs(page, "topaze");
  await expectSame(page, info);
  await expectNoHorizontalScroll(page);

  await act(page, "Terminer", task).click();
  await expect(line(page, task)).toHaveCount(0);
  await expectSame(page, info);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(line(page, task)).toBeVisible();
  await expectSame(page, info);

  await act(page, "Noter", met.name).click();
  const point = page.getByRole("dialog");
  await point.getByLabel("Ce qui s'est dit").fill("Tout va bien (fictif).");
  await point.getByRole("button", { name: "Enregistrer le point" }).click();
  await expect(line(page, met.name)).toHaveCount(0);
  await expectSame(page, info);

  await act(page, "Appeler", candidate.name).click();
  await page.getByRole("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await expect(line(page, candidate.name)).toHaveCount(0);
  await expectSame(page, info);

  await act(page, "Valider", passed.name).click();
  const outcome = page.getByRole("dialog", { name: "Valider la formation" });
  await outcome.getByText("Obtenue", { exact: true }).click();
  await outcome.getByRole("button", { name: "Enregistrer" }).click();
  await expect(line(page, passed.name)).toHaveCount(0);
  await expectSame(page, info);

  await act(page, "Valider", trainee.name).click();
  const gear = page.getByRole("dialog");
  await expect(gear).toContainText(trainee.name);
  await gear.getByRole("button", { name: "Enregistrer" }).click();
  await expect(line(page, trainee.name)).toHaveCount(0);
  await expectSame(page, info);

  // Settled on another page: the way back is a soft navigation.
  await line(page, mission)
    .getByRole("link", { name: `Confirmer : ${mission}` })
    .click();
  await page.getByRole("button", { name: /^Confirmer/ }).click();
  await expect(page.getByText("Présences enregistrées.")).toBeVisible();
  const elsewhere = await badge(page, info);
  await mainNav(page, info)
    .getByRole("link", { name: /^Aujourd'hui/ })
    .click();
  await expect(line(page, task)).toBeVisible();
  await expect(line(page, mission)).toHaveCount(0);
  await expectSame(page, info);
  expect(elsewhere).toBeGreaterThan(0);
});

test("réglé par quelqu'un d'autre : la pastille suit la liste après une navigation douce", async ({
  page,
}, info) => {
  const task = await lateTask("laser");
  await loginAs(page, "laser");
  await expect(line(page, task)).toBeVisible();
  await expectSame(page, info);
  await sectionNav(page).getByRole("link", { name: "Confiées" }).click();
  await expect(page).toHaveURL(/\/confiees$/);
  await query(
    "UPDATE todos SET completed_at = now(), completed_by_id = owner_id WHERE title = $1",
    [task],
  );
  await sectionNav(page).getByRole("link", { name: "Ma liste" }).click();
  await expect(cards(page)).toBeVisible();
  await expect(line(page, task)).toHaveCount(0);
  await expectSame(page, info);
  // Next keeps the layout: the badge stays that of the list.
  const now = await badge(page, info);
  await sectionNav(page).getByRole("link", { name: "Projets" }).click();
  await expect(page).toHaveURL(/\/projets$/);
  expect(await badge(page, info)).toBe(now);
});

test("un écran périmé est refusé : la date d'une collègue n'est pas écrasée", async ({
  page,
  browser,
}) => {
  const candidate = await lateCandidate();
  await loginAs(page, "topaze");
  await act(page, "Appeler", candidate.name).click();
  const mine = page.getByRole("dialog", { name: candidate.name });
  await mine.getByLabel("Prochaine étape").fill("Ma version (fictive)");

  const context = await browser.newContext();
  const other = await context.newPage();
  await loginAs(other, "diamant");
  await act(other, "Appeler", candidate.name).click();
  const hers = other.getByRole("dialog", { name: candidate.name });
  await hers.getByLabel("Prochaine étape").fill("Sa version (fictive)");
  await hers.getByRole("button", { name: "Enregistrer" }).click();
  await expect(hers).toBeHidden();
  await context.close();

  await mine.getByRole("button", { name: "Enregistrer" }).click();
  await expect(mine.getByRole("alert")).toContainText("Recharge la page", { ignoreCase: true });
  // What was typed stays.
  await expect(mine.getByLabel("Prochaine étape")).toHaveValue("Ma version (fictive)");
  const saved = await query("SELECT next_action FROM candidacies WHERE person_id = $1", [
    candidate.id,
  ]);
  expect(saved).toEqual([{ next_action: "Sa version (fictive)" }]);
});

test("le même espace sous chaque titre, sur une ligne ou deux ; axe sans erreur", async ({
  page,
}, info) => {
  await lateTask(
    "action",
    `Appeler la mairie pour réserver la grande salle du forum des associations ${unique()}`,
  );
  await loginAs(page, "action");
  await expect(page.getByTestId("today-line").first()).toBeVisible();
  // From the letters of the title to those of the line under it, whatever that line is.
  const titles = await page.getByTestId("line-title").evaluateAll((all) =>
    all.flatMap((title) => {
      const words = (of: Element) => {
        const text = document.createTreeWalker(of, NodeFilter.SHOW_TEXT).nextNode();
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        return range.getBoundingClientRect();
      };
      const next = title.nextElementSibling;
      if (!next) return [];
      return [
        {
          gap: words(next).top - words(title).bottom,
          tall: title.getBoundingClientRect().height > 50,
        },
      ];
    }),
  );
  expect(titles.length).toBeGreaterThan(1);
  const gaps = titles.map((t) => t.gap);
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1);
  if (isMobileProject(info)) expect(titles.some((t) => t.tall)).toBe(true);
  await expectNoHorizontalScroll(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id),
  ).toEqual([]);
});
