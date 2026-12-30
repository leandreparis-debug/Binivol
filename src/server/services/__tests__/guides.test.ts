// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Profile } from "@/generated/prisma/enums";
import { parseGuide } from "@/lib/guideMarkdown";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { guidesFor } from "@/server/services/guides";
import { collectUiTexts, uiSourceFiles } from "@/test/uiTexts";

const order = async (...profiles: Profile[]) =>
  (await guidesFor(new Set(profiles))).map((g) => g.key);

it("every guide for everybody, those of my functions first", async () => {
  expect(await order("LASER", "DIAMANT")).toEqual([
    "LASER",
    "DIAMANT",
    "a-faire.md",
    "TOPAZE",
    "ACTION",
    "FORMAT",
    "FORMAT_GP",
  ]);
  expect(await order()).toHaveLength(7);
  for (const guide of await guidesFor(new Set())) {
    expect(guide.blocks[0]?.type).toBe("h1");
  }
});

/*
 * The guides tell the screens of today. In a guide, bold is kept for the names
 * written on a screen, so that a renamed button fails here.
 */

const GUIDES = "docs/guides";
const guideFiles = readdirSync(GUIDES).filter((file) => file.endsWith(".md"));
const guides = guideFiles.map((file) => {
  const source = readFileSync(join(GUIDES, file), "utf8");
  const parts = parseGuide(source).flatMap((block) =>
    "items" in block ? block.items.flat() : block.content,
  );
  return { file, source, parts, text: parts.map((p) => p.text).join(" ") };
});

/** The examples of the design system, and the generator of `docs/permissions.md`. */
const NOT_SCREENS = ["src/app/(app)/design/", "src/server/policy/permissionsDoc.ts"];

const screens = collectUiTexts(
  ["src/app", "src/components", "src/lib", "src/server"]
    .flatMap(uiSourceFiles)
    .filter((file) => /\.tsx?$/.test(file) && !NOT_SCREENS.some((s) => file.startsWith(s))),
).map((t) => ({ ...t, text: t.text.replaceAll("&apos;", "'") }));

/** The addresses of `src/app`, groups left out: « /benevoles/[ref] ». */
const pages = uiSourceFiles("src/app")
  .filter((file) => file.endsWith("/page.tsx"))
  .map((file) => file.replace(/^src\/app|\/\([^)]+\)|\/page\.tsx$/g, "") || "/");

const opensPage = (href: string) => {
  const path = href.split(/[?#]/)[0] ?? "";
  return pages.includes(path) && (path === "/" || !(path in OLD_ADDRESSES));
};

/** Words the unit does not use. « Équipe » alone is fine: only the former section is not. */
const FORBIDDEN: readonly RegExp[] = [
  /actions? sociales?/iu,
  /(?<!\p{L})(co-?)?(parrain|marraine|filleul)\p{L}*/iu,
  /(?<!\p{L})capacités?(?!\p{L})/iu,
  /places? (restante|disponible|libre)s?/iu,
  /(?<!\p{L})(dans|depuis|rubrique|onglet|menu|page|ouvre) (« ?)?Équipe(?!\p{L})/u,
  /^Équipe$/u,
];
const isForbidden = (text: string) => FORBIDDEN.some((word) => word.test(text));

/** Kept: what the database still holds from the past, in a refusal and in the RGPD export. */
const HISTORY: readonly { file: string; text: string }[] = [
  {
    file: "src/server/errors.ts",
    text: "Une personne ne peut pas être sa propre marraine ou son propre parrain.",
  },
  { file: "src/server/services/gdprExport.ts", text: "filleul" },
  { file: "src/server/services/gdprExport.ts", text: "parrain" },
];
const isHistory = (t: { file: string; text: string }) =>
  HISTORY.some((h) => h.file === t.file && h.text === t.text);

it("every button and menu name in bold exists in the application", () => {
  const names = new Set(screens.map((t) => t.text));
  const wrong = guides.flatMap(({ file, parts }) =>
    parts.filter((p) => p.bold && !names.has(p.text)).map((p) => `${file}: ${p.text}`),
  );
  expect(wrong).toEqual([]);
  for (const { file, parts } of guides) {
    expect([file, parts.some((p) => p.bold)]).toEqual([file, true]);
  }
});

it("every link of a guide opens a page, none a former address", () => {
  const links = guides.flatMap(({ file, parts }) =>
    parts.flatMap((p) => (p.href ? [{ file, href: p.href }] : [])),
  );
  expect(links.length).toBeGreaterThan(0);
  expect(links.filter(({ href }) => !opensPage(href))).toEqual([]);
  expect(["/a-faire", "/nulle-part"].filter(opensPage)).toEqual([]);
});

it("every image of a guide exists", () => {
  const images = guides.flatMap(({ source }) =>
    [...source.matchAll(/^!\[[^\]]+\]\(([^)]+)\)$/gm)].map((m) => m[1] ?? ""),
  );
  expect(images.length).toBeGreaterThan(0);
  expect(images.filter((image) => !existsSync(join(GUIDES, image)))).toEqual([]);
});

it("no guide and no screen uses a word the unit left behind", () => {
  expect(guides.filter((g) => isForbidden(g.text)).map((g) => g.file)).toEqual([]);
  const found = screens.filter((t) => isForbidden(t.text));
  expect(
    found.filter((t) => !isHistory(t)).map((t) => `${t.file}:${String(t.line)} ${t.text}`),
  ).toEqual([]);
  expect(HISTORY.filter((h) => !found.some((t) => t.file === h.file && t.text === h.text))).toEqual(
    [],
  );
  for (const text of ["Équipe", "la rubrique Équipe", "2 places restantes", "Sa capacité"]) {
    expect([text, isForbidden(text)]).toEqual([text, true]);
  }
  expect(isForbidden("Une réunion d'équipe, sur place")).toBe(false);
});
