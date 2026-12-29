import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COLOR_TOKENS } from "@/app/(app)/design/_sections/tokens";
import manifest from "@/app/manifest";

/** Relative luminance (WCAG 2.1). */
function luminance(hex: string): number {
  const channels = [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio between two colours (WCAG 2.1). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Tokens read from `src/app/globals.css` (`:root`): the test follows the real values. */
function tokens(): Record<string, string> {
  const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
  const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  return Object.fromEntries(
    [...root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1] ?? "", m[2] ?? ""]),
  );
}

const raw = tokens();
const T = {
  surface: raw.surface ?? "",
  ink: raw.ink ?? "",
  action: raw.action ?? "",
  actionHover: raw["action-hover"] ?? "",
  band: raw.band ?? "",
  dangerSoft: raw["danger-soft"] ?? "",
  warnSoft: raw["warn-soft"] ?? "",
  lilac: raw.lilac ?? "",
  sky: raw.sky ?? "",
  danger: raw.danger ?? "",
  white: "#ffffff",
};

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("light green charter", () => {
  it("has the exact token values in globals.css", () => {
    const table: [string, string[]][] = [
      ["#ffffff", ["canvas", "surface"]],
      ["#d6f2e5", ["band", "veil", "line", "accent-2", "accent-soft", "ok-soft"]],
      ["#000000", ["ink", "ink-2", "muted", "accent-ink", "ok-ink", "warn-ink", "danger-ink"]],
      ["#78d2aa", ["action", "accent", "ok"]],
      ["#66c79b", ["action-hover"]],
      ["#e9e5ff", ["lilac"]],
      ["#bee8f9", ["sky"]],
      ["#fff787", ["warn", "warn-soft"]],
      ["#e30613", ["danger"]],
      ["#f8cbc0", ["danger-soft"]],
    ];
    const expected = Object.fromEntries(
      table.flatMap(([value, names]) => names.map((name) => [name, value])),
    );
    expect(raw).toMatchObject(expected);
  });

  it("has the radii and the type scale of the mock-ups", () => {
    const css = read("src/app/globals.css");
    for (const [name, px] of Object.entries({
      card: 24,
      panel: 28,
      inner: 16,
      field: 16,
      sheet: 32,
    })) {
      expect(css).toContain(`--radius-${name}: ${String(px)}px;`);
    }
    for (const [name, size, line] of [
      ["display", 34, 43],
      ["figure", 34, 40],
      ["title", 26, 33],
      ["section", 18, 26],
    ] as const) {
      expect(css).toContain(`--text-${name}: ${String(size)}px;`);
      expect(css).toContain(`--text-${name}--line-height: ${String(line)}px;`);
      expect(css).toContain(`--text-${name}--font-weight: 700;`);
      expect(css).toContain(`--text-${name}--letter-spacing: -0.025em;`);
    }
    expect(css).toContain("--text-body: 15px;");
    expect(css).toContain("--text-small: 14px;");
    expect(css).toContain("--text-small--line-height: 20px;");
  });

  it("colours the browser and the installed app with the band", () => {
    expect(manifest().theme_color).toBe("#d6f2e5");
    expect(read("src/app/layout.tsx")).toContain('themeColor: "#d6f2e5"');
  });

  it("lets the page shrink above the keyboard, without restricting zoom", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toContain('interactiveWidget: "resizes-content"');
    expect(layout).not.toMatch(/maximumScale|userScalable/);
  });

  it("is what the design page lists", () => {
    for (const token of COLOR_TOKENS) {
      expect([token.name, token.value.toLowerCase()]).toEqual([token.name, raw[token.name]]);
    }
    expect(COLOR_TOKENS.map((t) => t.name)).toEqual(
      expect.arrayContaining(["action", "action-hover", "band", "lilac", "sky"]),
    );
  });
});

describe("colour contrast (WCAG AA)", () => {
  it.each([
    ["ink on action", T.ink, T.action],
    ["ink on action-hover", T.ink, T.actionHover],
    ["ink on band", T.ink, T.band],
    ["ink on danger-soft", T.ink, T.dangerSoft],
    ["ink on warn-soft", T.ink, T.warnSoft],
    ["ink on lilac", T.ink, T.lilac],
    ["ink on sky", T.ink, T.sky],
    ["white on danger", T.white, T.danger],
  ])("%s ≥ 4.5:1", (_label, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("documents why text on the action green is black, never white", () => {
    expect(contrast(T.white, T.action)).toBeLessThan(4.5);
  });

  it("keeps ink, the focus ring colour, at 3:1 or more on white and on the band", () => {
    expect(contrast(T.ink, T.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(T.ink, T.band)).toBeGreaterThanOrEqual(3);
  });
});
