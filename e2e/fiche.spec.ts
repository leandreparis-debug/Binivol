import { expect, test, type Locator, type Page } from "@playwright/test";
import pg from "pg";
import { E2E_DATABASE_URL } from "../playwright.config";
import { expectNoSeriousViolation } from "./dossierFlow";
import { insert, query, somebody } from "./facts";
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

/** The Paris day, moved by `days`, `AAAA-MM-JJ`. */
const isoIn = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Paris",
  });

/** Presses `name`, then « Enregistrer quand même » when the server warns. */
async function saveAnyway(dialog: Locator, name: string) {
  await dialog.getByRole("button", { name, exact: true }).click();
  const accept = dialog.getByRole("button", { name: "Enregistrer quand même" });
  await expect(async () => {
    if (await accept.isVisible()) await accept.click();
    await expect(dialog).toBeHidden({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
}

/** « Valider la formation »: obtained, on the day proposed. */
async function obtained(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Valider la formation" });
  await dialog.getByText("Obtenue", { exact: true }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toBeHidden();
}

test("joindre la personne : un appui au téléphone, un grand numéro à l'ordinateur", async ({
  page,
}, info) => {
  await loginAs(page, "sans-fonction");
  const person = await reachable(page);
  await page.goto(person);
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  if (isMobileProject(info)) {
    // The touch pointer decides: the words of the phone, not those of the computer.
    await expect(header.getByText("Appeler", { exact: true })).toBeVisible();
    await expect(header.getByText("Écrire", { exact: true })).toBeVisible();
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
  await expect(header.getByText(/^\d\d( \d\d){4}$|@/)).toHaveCount(0);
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

test("la note de la fiche : sur tous les onglets, changée sur place, puis vidée", async ({
  page,
}, info) => {
  await loginAs(page, "action");
  await page.goto("/benevoles?statut=ACTIVE");
  const hrefs = await page
    .locator('a[href^="/benevoles/P-"]')
    .evaluateAll((all) => all.map((a) => (a.getAttribute("href") ?? "").split("?")[0] ?? ""));
  // The phone and the computer run together: one person each.
  const person = [...new Set(hrefs)][isMobileProject(info) ? 1 : 0] ?? "";
  const note = page.getByRole("region", { name: "Note de la fiche" });
  const field = page.getByLabel("Note de la fiche");
  const first = `Note fictive ${String(Date.now())}`;
  await page.goto(person);
  await page.getByRole("button", { name: /^(Ajouter une note|Modifier la note)$/ }).click();
  await expect(field).toBeFocused();
  await field.fill(`${first}\nDeuxième ligne`);
  await expectNoSeriousViolation(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(note).toContainText(first);
  await expect(page.getByRole("button", { name: "Modifier la note" })).toBeFocused();

  for (const tab of ["", "?onglet=formations", "?onglet=dossier", "?onglet=activite"]) {
    await page.goto(`${person}${tab}`);
    await expect(note).toContainText(first);
    await expect(note.getByText(/^Modifiée par .+ le /)).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
  await expectNoSeriousViolation(page);

  // Escape asks before dropping a text, then changes nothing; the shortcut of the keyboard saves.
  await page.getByRole("button", { name: "Modifier la note" }).click();
  await field.fill("Autre texte");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Continuer à écrire" })).toBeFocused();
  await expectNoSeriousViolation(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Effacer mon texte" }).click();
  await expect(note).toContainText(first);
  await page.getByRole("button", { name: "Modifier la note" }).click();
  await field.fill("");
  await page.keyboard.press("Control+Enter");
  // Still open, the field hides the note too: only the button says that it is saved.
  await expect(page.getByRole("button", { name: "Ajouter une note" })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("button", { name: "Ajouter une note" })).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("la personne à prévenir : rien avant le bouton, puis « Masquer »", async ({ page }) => {
  await loginAs(page, "topaze");
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  const { rows } = await db
    .query<{ ref: string }>(
      `SELECT ref FROM persons p WHERE status = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM emergency_contacts WHERE person_id = p.id AND phone_1 IS NOT NULL)
        ORDER BY ref LIMIT 1`,
    )
    .finally(() => db.end());
  const person = `/benevoles/${rows[0]?.ref ?? ""}`;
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
  const code = /^Inscrire en (\S+)$/.exec(name)?.[1] ?? "";
  expect(code).not.toBe("");
  await register.first().click();
  const dialog = page.getByRole("dialog");
  await expectNoSeriousViolation(page);
  await dialog.getByLabel("Date", { exact: true }).selectOption({ label: "Une autre date" });
  await dialog.getByLabel("Jour").fill(isoIn(0));
  await saveAnyway(dialog, "Inscrire");

  await todo.getByRole("button", { name: new RegExp(`^Valider ${code}`) }).click();
  await obtained(page);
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

/**
 * A fictional volunteer who has at once everything « Aperçu » can show, which
 * nobody of the seed has. Written in the e2e database, then deleted.
 */
async function withBusyVolunteer(tag: string, run: (person: string) => Promise<void>) {
  const id = `e2e_fiche_${tag}`;
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  const clean = async () => {
    await db.query("DELETE FROM mission_attendances WHERE person_id = $1", [id]);
    await db.query("DELETE FROM missions WHERE id LIKE $1", [`${id}_%`]);
    await db.query("DELETE FROM persons WHERE id = $1", [id]);
  };
  const training = (code: string, result: string, days: number, expires: number | null = null) =>
    db.query(
      `INSERT INTO training_records (id, person_id, reference_id, result, date, expires_at, updated_at)
       SELECT $1 || '_' || code, $1, id, $3::"TrainingResult", $4::date, $5::date, now()
         FROM reference_items WHERE code = $2`,
      [id, code, result, isoIn(days), expires === null ? null : isoIn(expires)],
    );
  try {
    await clean();
    const { rows } = await db.query<{ ref: string }>(
      `INSERT INTO persons (id, first_name, last_name, status, entry_date, email,
         nivol, regular_minor_supervisor, updated_at)
       VALUES ($1, 'Zoé', $2, 'ACTIVE', $3::date, $4, $5, true, now()) RETURNING ref`,
      [
        id,
        `Fictif${tag}`,
        isoIn(-700),
        `${id}@exemple.test`,
        tag === "mobile" ? "00097000001E" : "00097000002E",
      ],
    );
    await db.query(
      `INSERT INTO follow_ups (id, person_id, kind, scheduled_at, updated_at)
       VALUES ($1 || '_fu', $1, 'OTHER', $2::date, now())`,
      [id, isoIn(-9)],
    );
    await training("CRB", "PASSED", -600);
    await training("TCAU", "REGISTERED", 20);
    await training("TCAS", "PASSED", -900, -30);
    await training("PSE", "PASSED", -200);
    await training("F_CI", "PASSED", -100);
    await training("PSC", "REGISTERED", -3);
    for (let i = 1; i <= 12; i += 1) {
      await db.query(
        `INSERT INTO missions (id, type, name, date, duration_minutes, updated_at)
         VALUES ($1, 'POSTE', $2, $3::date, 240, now())`,
        [`${id}_${String(i)}`, `Poste fictif ${tag} ${String(i)}`, isoIn(-20 * i)],
      );
      await db.query(
        `INSERT INTO mission_attendances (id, mission_id, person_id, state, updated_at)
         VALUES ($1, $1, $2, 'PRESENT', now())`,
        [`${id}_${String(i)}`, id],
      );
    }
    await db.query(
      `INSERT INTO person_comments (id, person_id, author_id, body, created_at)
       SELECT $1 || '_' || n, $1, (SELECT id FROM users ORDER BY id LIMIT 1),
              'Remarque fictive ' || n || '.', now() - n * interval '1 day'
         FROM generate_series(1, 23) n`,
      [id],
    );
    await run(`/benevoles/${rows[0]?.ref ?? ""}`);
  } finally {
    await clean();
    await db.end();
  }
}

test("l'aperçu : chaque état à l'écran, puis chaque bouton le règle", async ({ page }, info) => {
  test.setTimeout(90_000);
  await loginAs(page, "topaze");
  await withBusyVolunteer(isMobileProject(info) ? "mobile" : "bureau", async (person) => {
    const region = (name: string) => page.getByRole("region", { name, exact: true });
    const todo = region("À traiter");
    await page.goto(person);
    const core = (code: string) =>
      region("Tronc commun").getByRole("listitem").filter({
        hasText: code,
      });
    await expect(core("CRB")).toContainText("acquis");
    await expect(core("TCAU")).toContainText(/prévu le \d\d\/\d\d\/\d{4}/);
    await expect(core("TCAS")).toContainText("à repasser");
    await expect(region("Peut faire").getByText("PSE", { exact: true })).toBeVisible();
    // The courses and the common core are not what she can do on the ground.
    await expect(region("Peut faire").getByText(/chef d'intervention|F_CI|CRB/)).toHaveCount(0);
    await expect(region("Suivi").getByText("En retard")).toBeVisible();
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);

    await todo.getByRole("button", { name: /^Valider PSC, / }).click();
    await obtained(page);
    await expect(todo.getByRole("button", { name: /^Valider PSC, / })).toHaveCount(0);

    await todo.getByRole("button", { name: "B3 vu" }).click();
    await expect(todo.getByRole("button", { name: "B3 vu" })).toHaveCount(0);
    // The same tick, on the card; the driving authorisation beside it, for everybody.
    const year = region("Vérifications de l'année");
    const box = (name: string | RegExp) => year.getByRole("checkbox", { name });
    // A person touches the words or the drawn box: the real one is under it.
    const touch = async (name: string | RegExp) => {
      const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.ok());
      await year.locator("label").filter({ hasText: name }).click();
      await saved;
    };
    await expect(box(/^B3 vu en \d{4}/)).toBeChecked();
    await touch(/^Autorisation de conduite \d{4}/);
    await expect(year.getByText(/^Coché par .* le /)).toHaveCount(2);
    // She no longer supervises minors: the B3 leaves the page, and comes back as it was.
    await touch("Encadre des mineurs");
    await expect(box(/^B3 vu/)).toHaveCount(0);
    await page.reload();
    await expect(box(/^Autorisation de conduite/)).toBeChecked();
    await expect(box(/^B3 vu/)).toHaveCount(0);
    await touch("Encadre des mineurs");
    await expect(box(/^B3 vu/)).toBeChecked();
    await expectNoSeriousViolation(page);

    await todo.getByRole("button", { name: "Faire le point" }).click();
    const point = page.getByRole("dialog", { name: "Compléter : Point de suivi" });
    await point.getByLabel("Compte rendu").fill("Point fictif : tout va bien.");
    await expectNoSeriousViolation(page);
    await point.getByRole("button", { name: "Enregistrer le point" }).click();
    await expect(point).toBeHidden();
    await expect(todo.getByRole("button", { name: "Faire le point" })).toHaveCount(0);
    await expect(region("Suivi").getByText("En retard")).toHaveCount(0);
    await expect(region("Suivi").getByText("Point annuel")).toBeVisible();

    await page.goto(`${person}?onglet=activite`);
    await expect(page.getByText("Point fictif : tout va bien.")).toBeVisible();
    const missions = page.locator("#missions").getByRole("listitem");
    await expect(missions).toHaveCount(10);
    await page.getByRole("link", { name: "Voir plus de missions" }).click();
    await expect(missions).toHaveCount(12);
    await expect(page.getByRole("link", { name: "Voir plus de missions" })).toHaveCount(0);
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);

    await page.goto(`${person}?onglet=dossier`);
    const remarks = page.getByText(/^Remarque fictive \d+\.$/);
    await expect(page.getByText(/^Les \d+ derniers sur 23 commentaires\.$/)).toBeVisible();
    const shown = await remarks.count();
    expect(shown).toBeLessThan(23);
    await page.getByRole("link", { name: "Voir plus", exact: true }).click();
    await expect(remarks).toHaveCount(23);
    await expect(page.getByRole("link", { name: "Voir plus", exact: true })).toHaveCount(0);
    // The focus goes to the first comment that was not there before.
    await expect(page.locator(":focus")).toContainText(`Remarque fictive ${String(shown + 1)}.`);
    await expectNoSeriousViolation(page);
    await expectNoHorizontalScroll(page);
  });
});

/** Passed trainings of a fictitious person, written straight in the database. */
async function passed(personId: string, lines: [code: string, date: string, expires?: string][]) {
  for (const [code, date, expires] of lines) {
    const [item] = await query<{ id: string }>("SELECT id FROM reference_items WHERE code = $1", [
      code,
    ]);
    await insert("training_records", {
      person_id: personId,
      reference_id: item?.id,
      result: "PASSED",
      date,
      expires_at: expires ?? null,
    });
  }
}

test("le PSE : son tronc commun, son recyclage, et une demande depuis sa carte", async ({
  page,
}) => {
  await loginAs(page, "sans-fonction");
  const region = (name: string) => page.getByRole("region", { name, exact: true });
  const year = Number(isoIn(0).slice(0, 4));
  const trainer = await somebody("Maud");
  const alone = await somebody("Noé");
  const open = async (id: string, tab: string) => {
    const [row] = await query<{ ref: string }>("SELECT ref FROM persons WHERE id = $1", [id]);
    await page.goto(`/benevoles/${row?.ref ?? ""}?onglet=${tab}`);
  };
  const day = `${String(year)}-01-01`;
  const fr = `01/01/${String(year)}`;
  try {
    await passed(trainer.id, [
      ["PSE", "2020-05-01"],
      ["FCFPSE", day, `${String(year + 1)}-12-31`],
    ]);
    await passed(alone.id, [["FCPSE", day, `${String(year)}-12-31`]]);

    await test.step("« Tronc commun PSE » : inscrire en OPR depuis la carte", async () => {
      await open(trainer.id, "apercu");
      const core = region("Tronc commun PSE");
      await expect(core).toContainText("0 sur 2");
      await expectNoSeriousViolation(page);
      await expectNoHorizontalScroll(page);
      await core.getByRole("button", { name: /^Inscrire en OPR/ }).click();
      const dialog = page.getByRole("dialog", { name: "Inscrire en OPR" });
      await dialog.getByLabel("Date", { exact: true }).selectOption({ label: "Une autre date" });
      await dialog.getByLabel(/^Jour/).fill(isoIn(40));
      await saveAnyway(dialog, "Inscrire");
      await expect(core).toContainText(/OPR.*prévu le/);
      await expect(core.getByRole("button", { name: /^Inscrire en OPR/ })).toHaveCount(0);
      await expect(core.getByRole("button", { name: /^Inscrire en ECG/ })).toBeVisible();
    });

    await test.step("la FCFPSE vaut une FCPSE, et la fiche dit pourquoi", async () => {
      await open(trainer.id, "formations");
      const line = region("Formations valides")
        .getByRole("listitem")
        .filter({
          hasText: `Par la FCFPSE du ${fr}`,
        });
      await expect(line).toContainText(`31/12/${String(year + 1)}`);
    });

    await test.step("« Ajouter une demande » est dans sa carte, et le focus revient", async () => {
      const wishes = region("Demandes de formation");
      await expect(wishes).toContainText("Aucune demande.");
      const add = wishes.getByRole("button", { name: "Ajouter une demande" });
      await add.click();
      const dialog = page.getByRole("dialog", { name: "Ajouter une demande de formation" });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(add).toBeFocused();
      await add.click();
      await dialog.getByRole("button", { name: "Ajouter", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(wishes).not.toContainText("Aucune demande.");
      await expect(add).toBeVisible();
      await expectNoSeriousViolation(page);
      await expectNoHorizontalScroll(page);
    });

    await test.step("une FCPSE sans PSE : « PSE à vérifier », puis son échéance", async () => {
      await open(alone.id, "formations");
      const valid = region("Formations valides");
      await expect(valid).not.toContainText(`31/12/${String(year)}`);
      await expect(region("À traiter")).toContainText("FCPSE sans PSE");
      await valid.getByRole("button", { name: "PSE à vérifier" }).click();
      const dialog = page.getByRole("dialog", { name: "Ajouter une formation" });
      await dialog.getByLabel(/^Date/).fill("2021-06-05");
      await saveAnyway(dialog, "Enregistrer");
      await expect(valid.getByRole("button", { name: "PSE à vérifier" })).toHaveCount(0);
      await expect(valid).toContainText(`31/12/${String(year)}`);
    });
  } finally {
    const ids = [trainer.id, alone.id];
    for (const table of ["training_wishes", "training_records"])
      await query(`DELETE FROM ${table} WHERE person_id = ANY($1)`, [ids]);
    await query("UPDATE persons SET archived_at = now() WHERE id = ANY($1)", [ids]);
  }
});
