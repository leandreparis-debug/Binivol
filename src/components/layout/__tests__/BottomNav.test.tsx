import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BottomNav } from "../BottomNav";
import { allowedSections } from "../sections";

vi.mock("next/navigation", () => ({ usePathname: () => "/benevoles/P-00012" }));

const sections = allowedSections(() => true);

it("names its five links, even those whose word is hidden", () => {
  render(<BottomNav sections={sections} />);
  expect(screen.getAllByRole("link")).toHaveLength(5);
  for (const { label } of sections) {
    expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
  }
});

it("marks the open section only", () => {
  render(<BottomNav sections={sections} />);
  expect(screen.getByRole("link", { name: "Bénévoles" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Bénévoles" })).toHaveClass(
    "inset-ring-ink",
    "font-bold",
  );
  expect(screen.getByRole("link", { name: "Aujourd'hui" })).not.toHaveAttribute("aria-current");
});

it("reads the badge with its meaning", () => {
  render(<BottomNav sections={sections} badges={{ parcours: 3 }} />);
  expect(screen.getByRole("link", { name: "Parcours, 3 relances en retard" })).toBeInTheDocument();
});
