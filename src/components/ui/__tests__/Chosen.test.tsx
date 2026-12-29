import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { filterClasses, SteadyLabel, tabClasses } from "@/components/ui/Chosen";

describe.each([
  ["tab", tabClasses, "bg-surface"],
  ["filter", filterClasses, "bg-action"],
] as const)("chosen %s", (_name, classesOf, background) => {
  const chosen = classesOf(true).split(" ");
  const other = classesOf(false).split(" ");

  it("is told by an ink outline and a bolder label, not by its background alone", () => {
    expect(chosen).toEqual(
      expect.arrayContaining([background, "inset-ring", "inset-ring-ink", "font-bold"]),
    );
    expect(other).toContain("font-medium");
    expect(other).not.toContain("inset-ring");
    expect(other).not.toContain(background);
  });

  it("keeps the outer focus ring in both states", () => {
    expect(chosen).toContain("focus-ring");
    expect(other).toContain("focus-ring");
  });
});

describe("SteadyLabel", () => {
  it("reserves the width of the bold label without repeating it to a screen reader", () => {
    render(
      <a href="/suivi">
        <SteadyLabel>Suivi</SteadyLabel>
      </a>,
    );
    const link = screen.getByRole("link", { name: "Suivi" });
    expect(link).toHaveTextContent(/^Suivi$/);
    expect(link.querySelector("[data-label='Suivi']")).toHaveClass(
      "after:invisible",
      "after:font-bold",
    );
  });
});
