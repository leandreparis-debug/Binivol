import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { FakeDataBanner } from "../FakeDataBanner";

it("is written in sentence case, black on yellow", () => {
  render(<FakeDataBanner />);
  expect(screen.getByText("Données fictives")).toHaveClass("bg-warn-soft", "text-ink");
  expect(screen.getByText("Données fictives")).not.toHaveClass("uppercase");
});

it("is placed by the shell: no page puts it among its actions", () => {
  const root = join(process.cwd(), "src/app/(app)");
  const pages = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    // /design is synthetic even without the demonstration mode.
    (file) => file.endsWith(".tsx") && !file.startsWith("design"),
  );
  const users = pages.filter((file) =>
    readFileSync(join(root, file), "utf8").includes("DataBanner"),
  );
  expect(users).toEqual([]);
});
