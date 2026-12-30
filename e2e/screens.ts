import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { query } from "./facts";
import { createHash } from "node:crypto";

/*
 * What `screens.spec.ts` needs: every page of the application, long and empty
 * contents, and what a person would see wrong on one screen.
 */

/** Every page of `src/app`, its dynamic segments kept (« /benevoles/[ref] »). */
export function pageRoutes(dir = "src/app", prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (!statSync(path).isDirectory()) {
      if (entry === "page.tsx") out.push(prefix || "/");
      continue;
    }
    if (entry === "api" || entry.startsWith("_")) continue;
    const segment = /^\(.*\)$/.test(entry) ? "" : `/${entry}`;
    out.push(...pageRoutes(path, `${prefix}${segment}`));
  }
  return out;
}

/** The four widths of the plan, and 1440 px with a zoom of 200 %. */
export const SIZES = [
  { name: "320", width: 320, height: 640 },
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1440", width: 1440, height: 900 },
  { name: "zoom200", width: 720, height: 450 },
] as const;

/**
 * Names, titles and addresses as long as a real one can be, one word without a
 * space among them. Local e2e database only.
 */
export async function writeLongContent(): Promise<void> {
  const sentence =
    "Poste de secours du semi-marathon de Versailles et du château, départ avenue de Paris, renfort demandé";
  // The longest a day is written: of another year, so with its year, and in September.
  const longDay = "make_date(extract(year FROM now())::int - 1, 9, 28)";
  const orders = [
    `UPDATE persons SET first_name = 'Marie-Antoinette-Élisabeth',
       last_name = 'de La Rochefoucauld-Montmorency-Luxembourg ' || right(ref, 3),
       email = 'marie-antoinette-elisabeth.delarochefoucauld-montmorency.' || right(ref, 3) || '@exemple.test',
       usage_name = NULL, profession = 'Responsable administrative et financière des collectivités'`,
    `UPDATE users SET name = 'Anne-Charlotte de Montesquiou-Fézensac ' || right(id, 3)`,
    `UPDATE missions SET name = '${sentence}', place = 'Gymnase Montbauron, 2 rue Jacques Boyceau, 78000 Versailles',
       organizer = 'AUTRE', organizer_other = 'Unité locale de Saint-Germain-en-Laye et de ses environs'`,
    `UPDATE training_sessions SET place = 'Maison de la Croix-Rouge, 2 bis rue de l''Indépendance-Américaine, Versailles'`,
    `UPDATE todos SET title = '${sentence}', note = repeat('${sentence}. ', 4)`,
    `UPDATE todo_projects SET name = 'Forum des associations et journée portes ouvertes de l''unité locale',
       description = repeat('${sentence}. ', 3)`,
    `UPDATE candidacies SET next_action = 'Rappeler après son retour de vacances pour fixer la rencontre',
       source = 'Forum des associations de Versailles et du Chesnay-Rocquencourt'`,
    `UPDATE candidacies SET follow_up_at = ${longDay} WHERE closed_at IS NULL`,
    `UPDATE follow_ups SET scheduled_at = ${longDay} WHERE done_at IS NULL AND cancelled_at IS NULL`,
    `UPDATE trainee_tracks SET gear_done_on = ${longDay} WHERE gear_done_on IS NOT NULL`,
    `UPDATE todos SET due_date = ${longDay} WHERE completed_at IS NULL AND due_date IS NOT NULL`,
    `UPDATE training_records SET date = ${longDay} WHERE result = 'TO_CONFIRM' AND cancelled_at IS NULL`,
    `UPDATE notifications SET title = '${sentence}'`,
  ];
  for (const order of orders) await query(order);
}

/** Opens the half-filled dossier of the seed to a known link (the real ones are drawn at random). */
export async function openSeedDossier(token: string): Promise<void> {
  await query(
    `UPDATE dossier_links SET token_hash = $1, expires_at = now() + interval '1 day', revoked_at = NULL
     WHERE id = 'seed_link_active'`,
    [createHash("sha256").update(token).digest("hex")],
  );
}

/** A local unit that starts: the accounts and the reference list, nobody else. */
export async function emptyEverything(): Promise<void> {
  await query(
    `TRUNCATE persons, missions, training_sessions, todos, todo_projects, notifications CASCADE`,
  );
}

/** What a person would see wrong on the open page, in words; an empty list is a good page. */
export async function screenFaults(page: Page, width: number): Promise<string[]> {
  return page.evaluate((expected) => {
    const faults: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > expected) faults.push(`défilement horizontal : ${doc.scrollWidth} px`);

    const shown = (el: Element) => {
      const box = el.getBoundingClientRect();
      return (
        box.width > 1 &&
        box.height > 1 &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        !el.closest("[aria-hidden='true']")
      );
    };
    const name = (el: Element) =>
      `<${el.tagName.toLowerCase()}> « ${(el.getAttribute("aria-label") ?? el.textContent).trim().replace(/\s+/g, " ").slice(0, 60)} »`;
    const scroller = (el: Element) => {
      for (let up = el.parentElement; up && up !== document.body; up = up.parentElement)
        if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth)
          return true;
      return false;
    };
    const ownText = (el: Element) =>
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());

    // One surface at a time: an open dialog hides the page behind it.
    const dialogs = document.querySelectorAll("[role=dialog]");
    const root = dialogs[dialogs.length - 1] ?? document.body;

    for (const el of root.querySelectorAll("*")) {
      if (!shown(el) || el.closest("svg")) continue;
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (ownText(el) && !scroller(el) && (box.right > expected + 1 || box.left < -1))
        faults.push(`hors de l'écran : ${name(el)}`);
      const clipsX = /hidden|clip/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const clipsY = /hidden|clip/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 2;
      if (
        (clipsX || clipsY) &&
        // Shortened on purpose, with « … »: the whole text is one click further.
        style.webkitLineClamp === "none" &&
        el.textContent.trim() &&
        !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)
      )
        faults.push(`texte coupé : ${name(el)}`);
    }

    // Dots, icons and avatars keep their shape beside a long text.
    for (const el of root.querySelectorAll("[class*='size-']")) {
      const box = el.getBoundingClientRect();
      const square = /(^| )size-[\d.]+( |$)/.test(el.getAttribute("class") ?? "");
      if (square && box.width > 0 && Math.abs(box.width - box.height) > 1.5)
        faults.push(
          `forme écrasée, ${Math.round(box.width)} × ${Math.round(box.height)} : <${el.tagName}> dans ${name(el.parentElement ?? el)}`,
        );
    }

    const targets =
      "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]";
    // What a finger can touch: an invisible area may be larger than the drawing.
    const reach = (el: Element, dx: number, dy: number) => {
      const box = el.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      const hit = document.elementFromPoint(x + dx, y + dy);
      return !!hit && el.contains(hit);
    };
    for (const el of root.querySelectorAll(targets)) {
      const input = el instanceof HTMLInputElement ? el : null;
      const label = /^(checkbox|radio|file)$/.test(input?.type ?? "") ? input?.labels?.[0] : null;
      const tall = (e: Element) => e.getBoundingClientRect().height;
      const target = label && tall(label) > tall(el) ? label : el;
      if (!shown(target)) continue;
      // A link inside a sentence is exempt (WCAG 2.5.8).
      const around = target.parentElement?.textContent.trim();
      if (getComputedStyle(target).display === "inline" && around !== target.textContent.trim())
        continue;
      const box = target.getBoundingClientRect();
      if (box.height >= 43.5 && box.width >= 43.5) continue;
      target.scrollIntoView({ block: "center", behavior: "instant" });
      const high = box.height >= 43.5 || (reach(target, 0, -21) && reach(target, 0, 21));
      const wide = box.width >= 43.5 || (reach(target, -21, 0) && reach(target, 21, 0));
      if (!high || !wide)
        faults.push(
          `cible de ${Math.round(box.width)} × ${Math.round(box.height)} : ${name(target)}`,
        );
    }
    // At the end of the page, the menu of a phone hides nothing.
    if (dialogs.length === 0) {
      window.scrollTo(0, doc.scrollHeight);
      const last = [...document.querySelectorAll("main :is(a[href], button:enabled)")]
        .filter(shown)
        .filter((el) => !el.closest(".sticky, .fixed") && !scroller(el))
        .at(-1);
      const box = last?.getBoundingClientRect();
      const inView = box && box.y + box.height / 2 > 0;
      if (last && inView && !reach(last, 0, 0)) faults.push(`caché en bas de page : ${name(last)}`);
    }
    window.scrollTo(0, 0);

    if (dialogs.length === 0) {
      const titles = [...document.querySelectorAll("h1")].filter(shown).length;
      if (titles !== 1) faults.push(`${titles} titres principaux`);
    }
    return [...new Set(faults)];
  }, width);
}

/**
 * With the keyboard of a phone open, about half the height is left: the button
 * that saves must still come into view, with nothing above it.
 */
export async function hiddenSaveButtons(page: Page): Promise<string[]> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 420 });
  const measure = () =>
    page.evaluate(() => {
      const root = document.querySelector("[role=dialog]") ?? document.querySelector("main");
      return [...(root?.querySelectorAll("form button[type=submit]") ?? [])].flatMap((button) => {
        if (!button.checkVisibility()) return [];
        button.scrollIntoView({ block: "nearest", behavior: "instant" });
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return button.contains(hit) ? [] : [`bouton caché, clavier ouvert : ${button.textContent}`];
      });
    });
  let hidden = await measure();
  // Once more when the page was still taking its new height.
  if (hidden.length > 0) {
    await page.waitForTimeout(500);
    hidden = await measure();
  }
  if (before) await page.setViewportSize(before);
  return hidden;
}
