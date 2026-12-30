// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/*
 * The screenshots of docs/captures/ are made by hand (`pnpm captures`), so an
 * image nobody shows stays old without anyone seeing it. Every image is named by
 * a document of today, and every image named exists. `decisions.md` is history.
 */
const markdown = (folder: string) =>
  readdirSync(folder)
    .filter((file) => file.endsWith(".md") && file !== "decisions.md")
    .map((file) => join(folder, file));

it("the captures are the ones the documents and the guides show, no more, no less", () => {
  const named = ["README.md", ...markdown("docs"), ...markdown("docs/guides")].flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/(?<![\w-])[\w-]+\.png/g)].map(([name]) => name),
  );
  // An icon of the application, not a capture.
  const shown = [...new Set(named)].filter((name) => name !== "apple-icon.png").sort();
  expect(readdirSync("docs/captures").sort()).toEqual(shown);
});
