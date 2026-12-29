// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PROJECT_COLOR_DOT, PROJECT_COLOR_LABELS, PROJECT_COLORS } from "@/lib/todos";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const shown = (dot: string) =>
  new RegExp(`--${/bg-(\w+)/.exec(dot)?.[1]}: (#[0-9a-f]{6});`).exec(css)?.[1];

it("names each project colour for what the screen shows, all different", () => {
  const colours = PROJECT_COLORS.map((c) => [PROJECT_COLOR_LABELS[c], shown(PROJECT_COLOR_DOT[c])]);
  expect(colours).toEqual([
    ["Noir", "#000000"],
    ["Bleu clair", "#bee8f9"],
    ["Vert", "#78d2aa"],
    ["Jaune", "#fff787"],
    ["Rouge", "#e30613"],
    ["Lilas", "#e9e5ff"],
  ]);
});

it("outlines every dot, so the pale ones show on white", () => {
  for (const c of PROJECT_COLORS) expect(PROJECT_COLOR_DOT[c]).toContain("ring-1 ring-ink");
});
