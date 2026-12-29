// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The light green charter has one rule that types cannot hold: the greens and
 * the yellow are backgrounds for black text, never text colours, never under
 * white text. This test reads the class strings of the application.
 */

/** Text of every string and template literal (comments are not literals). */
function stringLiterals(fileName: string, code: string): string[] {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) found.push(node.text);
    else if (ts.isTemplateExpression(node)) {
      found.push([node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" "));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Utility of a class: `aria-[current=page]:!text-white` → `text-white`. */
const utility = (token: string) => {
  const masked = token.replace(/\[[^\]]*\]/g, (m) => "_".repeat(m.length));
  return token.slice(masked.lastIndexOf(":") + 1).replace(/^!|!$/g, "");
};
const utilities = (classes: string) => classes.split(/\s+/).filter(Boolean).map(utility);

/** Optional opacity modifier: `/80` or `/[.8]`. */
const ALPHA = String.raw`(\/(\d+|\[[^\]]*\]))?`;
const match = (pattern: string) => new RegExp(`^${pattern}${ALPHA}$`);
const ACCENT_TEXT = match("text-(accent|action|ok|warn)");
const WHITE_TEXT = match("text-white");
const PALE_BACKGROUND = match(
  "bg-(accent|accent-2|accent-soft|accent-gradient|action|action-hover|ok|ok-soft|warn|warn-soft|danger-soft|band|veil|line|lilac|sky)",
);
const PALE_RING = match(
  "ring-(accent|accent-2|accent-soft|action|ok|warn|band|veil|line|lilac|sky)",
);
/** Opaque only: a translucent ink does not carry white text. */
const DARK_BACKGROUND = /^bg-(ink|danger)$/;

const accentText = (classes: string) => utilities(classes).some((u) => ACCENT_TEXT.test(u));
const whiteOnPale = (classes: string) => {
  const list = utilities(classes);
  return list.some((u) => WHITE_TEXT.test(u)) && list.some((u) => PALE_BACKGROUND.test(u));
};
const paleRing = (classes: string) => utilities(classes).some((u) => PALE_RING.test(u));
const whiteWithoutDark = (classes: string) => {
  const list = utilities(classes);
  return list.some((u) => WHITE_TEXT.test(u)) && !list.some((u) => DARK_BACKGROUND.test(u));
};
const eyebrow = (classes: string) => utilities(classes).includes("eyebrow");

const root = join(process.cwd(), "src");
const files = readdirSync(root, { recursive: true, encoding: "utf8" })
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => f.endsWith(".tsx") || /^lib\/[^/]+\.ts$/.test(f))
  .filter((f) => !/(__tests__|generated|\.test\.)/.test(f));
const literals = files.flatMap((file) =>
  stringLiterals(file, readFileSync(join(root, file), "utf8")).map((text) => ({
    file: relative(root, join(root, file)),
    text,
  })),
);
const offenders = (rule: (classes: string) => boolean) =>
  literals.filter((l) => rule(l.text)).map((l) => `${l.file}: ${l.text}`);

/** White text whose dark background is on a parent element, checked one by one. */
const ON_DARK_PARENT: [file: string, classes: string][] = [
  // `dark` variant: the card root is bg-ink (label and footer, icon disc, delta pill).
  ["components/ui/StatCard.tsx", "text-white/80"],
  ["components/ui/StatCard.tsx", "bg-white/10 text-white"],
  ["components/ui/StatCard.tsx", "bg-white/15 text-white"],
  // « Annuler » button inside the bg-ink toast.
  [
    "components/ui/Toast.tsx",
    "inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-control px-4 font-semibold text-white underline underline-offset-4 focus-ring hover:bg-white/10",
  ],
  // Paragraph inside the bg-ink import card of the side navigation.
  ["components/layout/SideNav.tsx", "text-small text-white/80"],
];

describe("colour usage rules", () => {
  it("detects the forbidden pairs, variants and opacities included, comments excluded", () => {
    expect(whiteOnPale("bg-accent p-2 rounded-pill text-white")).toBe(true);
    expect(whiteOnPale("text-white/80 flex hover:bg-warn")).toBe(true);
    expect(whiteOnPale("aria-[current=page]:bg-ok aria-[current=page]:text-white")).toBe(true);
    expect(whiteOnPale("bg-ink text-white hover:bg-white/10")).toBe(false);
    expect(whiteOnPale("bg-danger text-white")).toBe(false);
    expect(accentText("size-10 text-ok")).toBe(true);
    expect(accentText("text-ok-ink text-accent-ink")).toBe(false);
    expect(paleRing("focus-visible:ring-accent")).toBe(true);
    for (const background of ["bg-veil", "bg-line", "bg-accent-gradient"]) {
      expect(whiteOnPale(`${background} text-white`), background).toBe(true);
    }
    for (const ring of ["ring-veil", "ring-line", "ring-lilac", "ring-sky"]) {
      expect(paleRing(`focus-visible:${ring}`), ring).toBe(true);
    }
    expect(whiteOnPale("bg-warn text-white/[.8]")).toBe(true);
    expect(whiteOnPale("!bg-warn hover:!text-white")).toBe(true);
    expect(whiteOnPale("bg-warn! text-white!")).toBe(true);
    expect(accentText("!text-ok")).toBe(true);
    expect(stringLiterals("x.ts", "// text-ok\nconst a = `p-2 ${b} text-ok`;")).toEqual([
      "p-2   text-ok",
    ]);
  });

  it("detects white text that brings no dark background of its own", () => {
    expect(whiteWithoutDark("text-white")).toBe(true);
    expect(whiteWithoutDark("text-small text-white/[.8]")).toBe(true);
    expect(whiteWithoutDark("bg-ink/10 text-white")).toBe(true);
    expect(whiteWithoutDark("bg-ink text-white")).toBe(false);
    expect(whiteWithoutDark("bg-danger text-white!")).toBe(false);
    expect(whiteWithoutDark("aria-[current=page]:bg-ink aria-[current=page]:text-white")).toBe(
      false,
    );
  });

  it("scans the application", () => {
    expect(files.length).toBeGreaterThan(80);
    expect(files).toContain("lib/todos.ts");
  });

  it("no accent-coloured text: too pale on white", () => {
    expect(offenders(accentText)).toEqual([]);
  });

  it("no white text on a pale background", () => {
    expect(offenders(whiteOnPale)).toEqual([]);
  });

  it("no white text without a dark background, unless its parent is listed as dark", () => {
    const found = literals.filter((l) => whiteWithoutDark(l.text));
    const listed = (l: { file: string; text: string }) =>
      ON_DARK_PARENT.some(([file, text]) => file === l.file && text === l.text);
    expect(found.filter((l) => !listed(l)).map((l) => `${l.file}: ${l.text}`)).toEqual([]);
    // An entry that matches nothing any more must leave the list.
    const stale = ON_DARK_PARENT.filter(
      ([file, text]) => !found.some((l) => l.file === file && l.text === text),
    );
    expect(stale).toEqual([]);
  });

  it("no pale focus ring: it would vanish on white", () => {
    expect(offenders(paleRing)).toEqual([]);
  });

  it("no upper-case eyebrow", () => {
    expect(offenders(eyebrow)).toEqual([]);
    expect(readFileSync(join(root, "app/globals.css"), "utf8")).not.toContain("eyebrow");
  });
});
