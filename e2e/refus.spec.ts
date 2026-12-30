import { readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { emptyCounts } from "../src/server/import/report";
import {
  bornYearsAgo,
  createCandidate,
  createLink,
  fictitious,
  fillIdentity,
  next,
  phone,
} from "./dossierFlow";
import { insert, query, unique } from "./facts";
import { isMobileProject, loginAs } from "./helpers";

/*
 * Every address of the application, read from `src/app`: closed without an account, with a made up
 * cookie, and with the open session of a deactivated account. A new page or download is checked
 * without touching this file; a new kind of `[parameter]` fails until it has an example below.
 */

/** Open to a visitor on purpose. `/dossier` has its own test, below. */
const PUBLIC = [
  "/connexion",
  "/acces",
  "/confidentialite",
  "/api/auth/[...nextauth]",
  "/api/health",
];
/** Fails on purpose, to show the error page (the design pages only). */
const BROKEN = "/design/erreur";
/** Behind its own secret (`CRON_SECRET`), whoever asks. */
const DAILY_TASK = "/api/taches/quotidienne";

/** The addresses under `src/app`, the groups `(…)` left out. */
function addresses(): string[] {
  const root = join(process.cwd(), "src/app");
  const all = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(sep))
    .filter((parts) => /^(page\.tsx|route\.ts)$/.test(parts.at(-1) ?? ""))
    .map(
      (parts) =>
        `/${parts
          .slice(0, -1)
          .filter((p) => !/^\(.*\)$/.test(p))
          .join("/")}`,
    );
  return [...new Set(all)].sort();
}

/** The address filled with things that exist: a refusal must not come from a wrong address. */
async function realAddresses(): Promise<{ path: string; hidden: string[] }[]> {
  const one = async (sql: string) => {
    const [row] = await query<{ value: string }>(sql);
    if (!row) throw new Error(`rien dans la base : ${sql}`);
    return row.value;
  };
  const [person] = await query<{ ref: string; last_name: string }>(
    `SELECT p.ref, p.last_name FROM persons p JOIN trainee_tracks t ON t.person_id = p.id
     WHERE t.ended_on IS NULL AND p.status = 'ACTIVE' ORDER BY p.ref LIMIT 1`,
  );
  if (!person) throw new Error("aucun stagiaire");
  const run = await insert("import_runs", {
    actor_label: "Essai",
    dry_run: true,
    file_name: `essai-${unique()}.xlsx`,
    file_size: 1,
    file_sha256: "0".repeat(64),
    report: JSON.stringify({ file: { name: "", sha256: "" }, counts: emptyCounts(), issues: [] }),
  });
  const examples: Record<string, string> = {
    "/benevoles/[ref]": person.ref,
    "/parcours/stagiaires/[ref]": person.ref,
    "/api/rgpd/[ref]": person.ref,
    "/benevoles/[ref]/dossier/apercu/[document]": "charte",
    "/benevoles/missions/[id]": await one("SELECT id AS value FROM missions ORDER BY id LIMIT 1"),
    "/projets/[id]": await one("SELECT id AS value FROM todo_projects ORDER BY id LIMIT 1"),
    "/a-faire/projets/[id]": await one("SELECT id AS value FROM todo_projects ORDER BY id LIMIT 1"),
    "/formations/sessions/[id]": await one(
      "SELECT id AS value FROM training_sessions ORDER BY id LIMIT 1",
    ),
    "/api/documents/[id]": await one("SELECT id AS value FROM documents ORDER BY id LIMIT 1"),
    "/api/exports/[kind]": "annuaire",
    "/api/import/[id]": run,
  };
  return addresses()
    .filter((a) => !PUBLIC.includes(a) && !a.startsWith("/dossier") && a !== DAILY_TASK)
    .map((address) => {
      let done = "";
      let path = "";
      for (const part of address.split("/").slice(1)) {
        done += `/${part}`;
        if (!part.startsWith("[")) path += `/${part}`;
        else {
          const example = examples[done];
          if (!example) throw new Error(`Donne un exemple pour ${done}`);
          path += `/${example}`;
        }
      }
      return { path: path || "/", hidden: [person.last_name, person.ref] };
    });
}

/** Refused: sent to the sign-in page, or 401. Nothing of anybody in the answer. */
async function expectRefused(request: APIRequestContext, state: string) {
  for (const { path, hidden } of await realAddresses()) {
    const response = await request.get(path, { maxRedirects: 0 });
    const body = await response.text();
    const status = response.status();
    const to = response.headers().location ?? "";
    // A page already being sent cannot change its status: the redirection is then in its text.
    const refused =
      status === 401 ||
      (status >= 300 && status < 400 && to.endsWith("/connexion")) ||
      (status === 200 && body.includes("NEXT_REDIRECT;replace;/connexion;"));
    expect(refused, `${state} : ${path} répond ${String(status)} ${to}`).toBe(true);
    for (const word of hidden)
      if (!path.includes(word)) expect(body, `${state} : ${path}`).not.toContain(word);
  }
}

test.beforeEach(({}, info) => {
  test.skip(isMobileProject(info), "Mêmes adresses sur mobile : vérifiées une fois.");
});

test("la liste des adresses est lue dans le code", async () => {
  const all = addresses();
  expect(all.length).toBeGreaterThan(50);
  for (const known of ["/", "/benevoles/[ref]", "/api/rgpd/[ref]", ...PUBLIC, DAILY_TASK])
    expect(all).toContain(known);
  expect((await realAddresses()).length).toBeGreaterThan(45);
});

test("ces adresses répondent à un responsable connecté", async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, "sans-fonction");
  for (const { path } of await realAddresses()) {
    if (path === BROKEN) continue;
    const response = await page.request.get(path);
    // No dossier under way: its three pages and the preview say so in their own way.
    const without = /\/dossier(\/|$)|^\/design|^\/api\/documents\//.test(path);
    if (!without) expect(response.status(), path).toBe(200);
    expect(response.url(), path).not.toMatch(/\/connexion/);
    expect(response.status(), path).not.toBe(401);
    expect(response.status(), path).toBeLessThan(500);
  }
});

test("sans compte, et avec un faux jeton : aucune page, aucun téléchargement", async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  for (const [state, headers] of [
    ["sans session", {}],
    ["faux jeton", { Cookie: `authjs.session-token=${"0".repeat(64)}` }],
  ] as const) {
    const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: headers });
    await expectRefused(request, state);
    await request.dispose();
  }
});

test("un compte désactivé, sa session encore ouverte : aucune page, aucun téléchargement", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = `e2e.refus.${unique()}@binivol.test`;
  const id = await insert("users", { email, name: "Compte fictif à fermer" });
  await page.goto("/connexion");
  await page.getByRole("button", { name: email }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/connexion"));
  expect((await page.request.get("/api/exports/annuaire")).status()).toBe(200);
  // The session stays in the database: it is the account that is refused.
  await query("UPDATE users SET active = false WHERE id = $1", [id]);
  const left = await query("SELECT 1 FROM sessions WHERE user_id = $1", [id]);
  expect(left.length).toBeGreaterThan(0);
  await expectRefused(page.request, "compte désactivé");
});

test("la tâche quotidienne refuse sans son secret, même à un responsable connecté", async ({
  page,
}) => {
  await loginAs(page, "topaze");
  const wrong = "Bearer mauvais-secret-de-plus-de-32-caracteres";
  for (const headers of [undefined, { Authorization: wrong }]) {
    const response = await page.request.post(DAILY_TASK, { headers });
    expect([401, 503]).toContain(response.status());
  }
});

test("un dossier par lien : fermé sans jeton, avec un faux, et une fois le lien expiré", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const own = addresses().filter((a) => a.startsWith("/dossier"));
  // One more address under a link: say here what it answers without one.
  expect(own).toEqual([
    "/dossier",
    "/dossier/adresse",
    "/dossier/apercu/[document]",
    "/dossier/lien-invalide",
    "/dossier/ouvrir",
  ]);
  const expectClosed = async (request: APIRequestContext, state: string) => {
    const home = await request.get("/dossier");
    const text = await home.text();
    expect(text, state).toContain("plus valable.");
    expect(text, state).not.toContain("Ton dossier de bénévole");
    const suggestion = await request.post("/dossier/adresse", { data: { q: "1 rue" } });
    expect(suggestion.status(), state).toBe(401);
    for (const document of ["dossier", "charte", "aptitude", "reglement"]) {
      const file = await request.get(`/dossier/apercu/${document}`);
      expect([401, 403, 404], `${state} ${document}`).toContain(file.status());
      expect((await file.body()).subarray(0, 4).toString()).not.toBe("%PDF");
    }
  };
  for (const [state, headers] of [
    ["sans jeton", {}],
    ["faux jeton", { Cookie: `binivol_dossier=${"A".repeat(43)}` }],
  ] as const) {
    const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: headers });
    await expectClosed(request, state);
    await request.dispose();
  }

  const who = fictitious("Expire");
  await loginAs(page, "diamant");
  const ref = await createCandidate(page, who);
  const url = await createLink(page);
  const visitor = await phone(browser);
  await visitor.page.goto(url);
  await next(visitor.page, "Ton identité");
  await fillIdentity(visitor.page, bornYearsAgo(30));
  await query(
    `UPDATE dossier_links SET created_at = now() - interval '9 days',
            expires_at = now() - interval '1 hour'
     WHERE person_id = (SELECT id FROM persons WHERE ref = $1)`,
    [ref],
  );
  await expectClosed(visitor.context.request, "lien expiré");
  // The page left open saves nothing more, and the link itself opens nothing.
  await visitor.page.locator("#dossier-identity-birthCity").fill("Ville trop tard");
  await visitor.page.waitForTimeout(3_000);
  const [late] = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM dossier_submissions
     WHERE person_id = (SELECT id FROM persons WHERE ref = $1) AND data::text LIKE '%trop tard%'`,
    [ref],
  );
  expect(late?.n).toBe(0);
  const again = await phone(browser);
  await again.page.goto(url);
  await expect(again.page).toHaveURL(/\/dossier\/lien-invalide$/);
  await again.context.close();
  await visitor.context.close();
});
