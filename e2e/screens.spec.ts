import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./facts";
import { loginAs } from "./helpers";
import {
  emptyEverything,
  hiddenSaveButtons,
  openSeedDossier,
  pageRoutes,
  screenFaults,
  SIZES,
  writeLongContent,
} from "./screens";

/*
 * Every page of the application at 320, 390, 768 and 1440 px and with a zoom
 * of 200 %, with very long names and titles, then in an empty local unit: no
 * sideways scroll, no cut text, one title, targets of 44 px. The list comes from
 * `src/app`: a page left out makes the first test fail.
 *
 * It rewrites the whole e2e database, so its project runs alone, after all the others.
 */

test.describe.configure({ mode: "serial" });

/** Former addresses: they only lead elsewhere (`oldAddresses.test.ts`). */
const REDIRECTS = [
  "/a-faire",
  "/a-faire/confiees",
  "/a-faire/projets",
  "/a-faire/projets/[id]",
  "/alertes",
  "/candidats",
  "/candidats/suivi",
  "/formations/attente",
  "/formations/matrice",
  "/formations/saisie",
  "/formations/sessions",
  "/formations/trouver",
  "/parcours",
  "/rappels",
];

/** Shows an error on purpose, for `design.spec.ts`. */
const NOT_A_SCREEN = ["/design/erreur"];

const SIGNED_OUT = ["/connexion", "/acces", "/dossier/lien-invalide", "/dossier/ouvrir"];

/** Pages of one person, date, mission or project: the route, and what to put in it. */
async function peopleScreens(): Promise<Record<string, string[]>> {
  const one = async (sql: string) => {
    const [row] = await query<{ value: string }>(sql);
    if (!row) throw new Error(`Rien pour ${sql}`);
    return row.value;
  };
  const refOf = (submission: string) =>
    one(`SELECT p.ref AS value FROM persons p JOIN dossier_submissions s ON s.person_id = p.id
         WHERE s.id = '${submission}'`);
  const [candidate, gaia, signed, minor, volunteer, trainee, session] = await Promise.all([
    refOf("seed_sub_draft"),
    refOf("seed_sub_signed"),
    refOf("seed_sub_adult"),
    refOf("seed_sub_minor"),
    one(`SELECT p.ref AS value FROM persons p WHERE p.status = 'ACTIVE'
         ORDER BY (SELECT count(*) FROM mission_attendances a WHERE a.person_id = p.id) DESC, p.ref
         LIMIT 1`),
    one(`SELECT p.ref AS value FROM persons p JOIN trainee_tracks t ON t.person_id = p.id
         WHERE t.ended_on IS NULL ORDER BY p.ref LIMIT 1`),
    one(`SELECT session_id AS value FROM training_records WHERE session_id IS NOT NULL
         GROUP BY session_id ORDER BY count(*) DESC, session_id LIMIT 1`),
  ]);
  const mission = "/benevoles/missions/seed_ms_next_poste";
  return {
    "/benevoles/[ref]": [
      `/benevoles/${volunteer}`,
      `/benevoles/${volunteer}?onglet=formations`,
      `/benevoles/${volunteer}?onglet=activite`,
      `/benevoles/${volunteer}?onglet=dossier&voir=historique`,
      `/benevoles/${candidate}?onglet=dossier&voir=arrivee`,
      `/benevoles/${gaia}?onglet=dossier&voir=arrivee`,
    ],
    "/benevoles/[ref]/dossier": [`/benevoles/${signed}/dossier`],
    "/benevoles/[ref]/dossier/contresigner": [`/benevoles/${signed}/dossier/contresigner`],
    "/benevoles/[ref]/dossier/sur-place": [`/benevoles/${minor}/dossier/sur-place`],
    "/benevoles/missions/[id]": [mission],
    "/benevoles/missions/[id]/modifier": [`${mission}/modifier`],
    "/benevoles/missions/[id]/inscrire": [`${mission}/inscrire`],
    "/formations/sessions/[id]": [`/formations/sessions/${session}`],
    "/parcours/stagiaires/[ref]": [`/parcours/stagiaires/${trainee}`],
    "/projets/[id]": ["/projets/seed_tp_forum"],
  };
}

/** Other faces of a page, chosen in the address. */
const VIEWS: Record<string, string[]> = {
  "/": ["/", "/?voir=corriger"],
  "/benevoles/suivi": ["/benevoles/suivi", "/benevoles/suivi?voir=relancer"],
  "/benevoles/competences": ["/benevoles/competences", "/benevoles/competences?vue=tableau"],
  "/chiffres/liste": ["/chiffres/liste?voir=arrivees"],
};

/** Pages without a dynamic segment, signed in. `/dossier` has its own test. */
const plainRoutes = () =>
  pageRoutes().filter(
    (route) =>
      !route.includes("[") &&
      ![...REDIRECTS, ...NOT_A_SCREEN, ...SIGNED_OUT, "/dossier"].includes(route),
  );

async function faultsAtEverySize(page: Page, address: string): Promise<string[]> {
  const faults: string[] = [];
  for (const { name, width, height } of SIZES) {
    await page.setViewportSize({ width, height });
    // The current tab comes into view after the change of width.
    await page.evaluate(() => new Promise(requestAnimationFrame));
    let found = await screenFaults(page, width);
    // Once more when the page was still taking its new width.
    if (found.length > 0) {
      await page.waitForTimeout(500);
      found = await screenFaults(page, width);
    }
    for (const fault of found) faults.push(`${address} ${name} ${fault}`);
  }
  for (const fault of await hiddenSaveButtons(page)) faults.push(`${address} ${fault}`);
  return faults;
}

async function visit(page: Page, addresses: string[]) {
  const faults: string[] = [];
  for (const address of addresses) {
    await page.goto(address);
    faults.push(...(await faultsAtEverySize(page, address)));
  }
  expect(faults).toEqual([]);
}

test("chaque page a sa place dans la liste", async () => {
  const known = Object.keys(await peopleScreens());
  const missing = pageRoutes().filter(
    (r) => r.includes("[") && ![...known, ...REDIRECTS].includes(r),
  );
  expect(missing).toEqual([]);
  expect(plainRoutes().length).toBeGreaterThan(25);
});

test("noms et titres très longs : rien ne déborde, rien n'est coupé", async ({ page }) => {
  test.setTimeout(300_000);
  const people = Object.values(await peopleScreens()).flat();
  await writeLongContent();
  await visit(page, SIGNED_OUT);
  await loginAs(page, "topaze");
  // The people of a date, in a window on a phone.
  const date = people
    .find((a) => a.startsWith("/formations/sessions/"))
    ?.split("/")
    .pop();
  await visit(page, [
    ...plainRoutes().flatMap((route) => VIEWS[route] ?? [route]),
    ...people,
    `/formations?date=${date ?? ""}`,
  ]);
});

test("chaque fenêtre : entière, sans faute axe, fermée par Échap, focus rendu", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await loginAs(page, "topaze");
  const people = Object.values(await peopleScreens()).flat();
  const faults: string[] = [];
  let opened = 0;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const seen = new Set<string>();
    for (const address of [...plainRoutes().filter((r) => r !== "/design"), ...people]) {
      await page.goto(address);
      const openers = page.locator("main button[aria-haspopup=dialog]:visible:enabled");
      for (let i = 0; i < (await openers.count()); i += 1) {
        const opener = openers.nth(i);
        // One per kind of window: the same text on another row opens the same one.
        const kind = `${address.replace(/P-\d+/, "")} ${(await opener.innerText()).trim()}`;
        if (seen.has(kind)) continue;
        seen.add(kind);
        const where = `${kind} ${String(width)}`;
        await opener.focus();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog");
        await expect(dialog, where).toBeVisible();
        opened += 1;
        for (const fault of await screenFaults(page, width)) faults.push(`${where} ${fault}`);
        if (width === 390)
          for (const fault of await hiddenSaveButtons(page)) faults.push(`${where} ${fault}`);
        const { violations } = await new AxeBuilder({ page }).include("[role=dialog]").analyze();
        for (const v of violations) faults.push(`${where} axe ${v.id}`);
        await page.keyboard.press("Escape");
        await expect(dialog, where).toBeHidden();
        await expect(opener, where).toBeFocused();
      }
    }
  }
  expect(faults).toEqual([]);
  expect(opened).toBeGreaterThan(40);
});

test("dossier du candidat : chaque étape à chaque largeur", async ({ page }) => {
  const token = "e2eScreens".padEnd(43, "x");
  await openSeedDossier(token);
  await page.goto(`/dossier/ouvrir#${token}`);
  const title = page.getByTestId("dossier-step-title");
  const forward = page.getByRole("button", {
    name: /^(Commencer|Continuer|Reprendre|Relire|Continuer quand même)$/,
  });
  await expect(forward.first()).toBeVisible();
  const faults: string[] = [];
  const steps = new Set<string>();
  // The steps left, then the review; an incomplete step asks twice.
  for (let press = 0; press < 12 && (await forward.count()) > 0; press += 1) {
    const step = (await title.textContent()) ?? "";
    steps.add(step);
    faults.push(...(await faultsAtEverySize(page, step)));
    await forward.last().click();
    await expect(
      page
        .getByRole("button", { name: "Continuer quand même" })
        .or(title.filter({ hasNotText: step }))
        .first(),
    ).toBeVisible();
  }
  steps.add((await title.textContent()) ?? "");
  faults.push(...(await faultsAtEverySize(page, "Relis ton dossier")));
  // Already filled in by the seed: only reached from the review.
  await page.getByRole("button", { name: "Modifier : Ton identité" }).click();
  await expect(title).toHaveText("Ton identité");
  faults.push(...(await faultsAtEverySize(page, "Ton identité")));
  expect(faults).toEqual([]);
  expect([...steps]).toEqual(
    expect.arrayContaining([
      "Te joindre",
      "Personne à prévenir",
      "Ton profil",
      "Relis ton dossier",
    ]),
  );
});

test("une unité locale vide : chaque page s'ouvre et le dit", async ({ page }) => {
  test.setTimeout(240_000);
  await emptyEverything();
  await loginAs(page, "topaze");
  await visit(
    page,
    plainRoutes().flatMap((route) => VIEWS[route] ?? [route]),
  );
});
