// @vitest-environment node
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { isTestFile, sourceFiles } from "./sourceFiles";

/**
 * The production image is built from the Docker context: a file read from disk
 * at run time must be let in by `.dockerignore` **and** traced by
 * `outputFileTracingIncludes`, otherwise it is missing online only.
 */

/** `.dockerignore` rules, in order (rooted patterns; the last match wins, `!` lets back in). */
const rules = readFileSync(".dockerignore", "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"))
  .map((line) => ({ keep: line.startsWith("!"), pattern: line.replace(/^!?\/?|\/$/g, "") }));

/** A pattern excludes the paths it matches and everything below them. */
function isExcluded(file: string): boolean {
  const parts = file.split("/");
  const parents = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  let excluded = false;
  for (const { keep, pattern } of rules) {
    if (parents.some((p) => path.matchesGlob(p, pattern))) excluded = !keep;
  }
  return excluded;
}

const traced = Object.values(nextConfig.outputFileTracingIncludes ?? {})
  .flat()
  .map((pattern) => pattern.replace(/^\.\//, ""));

/** Paths the code builds from the working directory, as `a/b/c` prefixes. */
const readAtRunTime = sourceFiles()
  .filter(({ file }) => !isTestFile(file))
  .flatMap(({ content }) =>
    [...content.matchAll(/join\(\s*process\.cwd\(\),((?:\s*"[^"]+",?)+)/g)].map((m) =>
      [...(m[1] ?? "").matchAll(/"([^"]+)"/g)].map((s) => s[1]).join("/"),
    ),
  );

describe("files read at run time reach the production image", () => {
  it("finds the guides, the templates, the fonts and the postal codes", () => {
    expect([...new Set(readAtRunTime)].sort()).toEqual([
      "assets/fonts",
      "assets/modeles",
      "docs/guides",
      "src/server/geo/postal-codes.txt",
    ]);
  });

  it("each of them is traced by next.config.ts", () => {
    const missing = readAtRunTime.filter((p) => !traced.some((t) => t.startsWith(p)));
    expect(missing).toEqual([]);
  });

  it.each(traced)("%s matches files, none excluded by .dockerignore", (pattern) => {
    const files = globSync(pattern).filter((f) => path.extname(f) !== "");
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter(isExcluded)).toEqual([]);
  });

  it("the other docs, the secrets and the stored documents stay out", () => {
    for (const file of ["docs/deploy.md", "docs/captures/a.png", ".env", "storage/x.pdf"]) {
      expect(isExcluded(file), file).toBe(true);
    }
  });
});
