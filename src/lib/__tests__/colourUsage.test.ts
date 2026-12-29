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

/** Utility of a class, without its variants: `aria-[current=page]:text-white` → `text-white`. */
const utility = (token: string) =>
  token.slice(token.replace(/\[[^\]]*\]/g, (m) => "_".repeat(m.length)).lastIndexOf(":") + 1);
const utilities = (classes: string) => classes.split(/\s+/).filter(Boolean).map(utility);

const ACCENT_TEXT = /^text-(accent|action|ok|warn)(\/\d+)?$/;
const WHITE_TEXT = /^text-white(\/\d+)?$/;
const PALE_BACKGROUND =
  /^bg-(accent|accent-2|accent-soft|action|action-hover|ok|ok-soft|warn|warn-soft|danger-soft|band|lilac|sky)(\/\d+)?$/;
const PALE_RING = /^ring-(accent|accent-2|accent-soft|action|ok|warn|band)(\/\d+)?$/;

const accentText = (classes: string) => utilities(classes).some((u) => ACCENT_TEXT.test(u));
const whiteOnPale = (classes: string) => {
  const list = utilities(classes);
  return list.some((u) => WHITE_TEXT.test(u)) && list.some((u) => PALE_BACKGROUND.test(u));
};
const paleRing = (classes: string) => utilities(classes).some((u) => PALE_RING.test(u));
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
    expect(stringLiterals("x.ts", "// text-ok\nconst a = `p-2 ${b} text-ok`;")).toEqual([
      "p-2   text-ok",
    ]);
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

  it("no pale focus ring: it would vanish on white", () => {
    expect(offenders(paleRing)).toEqual([]);
  });

  it("no upper-case eyebrow", () => {
    expect(offenders(eyebrow)).toEqual([]);
    expect(readFileSync(join(root, "app/globals.css"), "utf8")).not.toContain("eyebrow");
  });
});
