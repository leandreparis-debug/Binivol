import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MainNav } from "../MainNav";
import { allowedSections } from "../sections";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

const sections = allowedSections(() => true);

beforeEach(() => {
  pathname.current = "/";
});

it.each([
  ["/benevoles/suivi", "Bénévoles"],
  ["/parcours/candidats", "Parcours"],
  ["/parcours/stagiaires", "Parcours"],
  ["/benevoles/competences", "Bénévoles"],
  ["/alertes", "Aujourd'hui"],
])("on %s, only « %s » is current", (path, label) => {
  pathname.current = path;
  render(<MainNav sections={sections} />);
  const current = screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page");
  expect(current.map((link) => link.textContent)).toEqual([label]);
});

it("counts the late reminders of the candidates on Parcours", () => {
  render(<MainNav sections={sections} badges={{ parcours: 2 }} />);
  expect(screen.getByRole("link", { name: "Parcours, 2 relances en retard" })).toHaveAttribute(
    "href",
    "/parcours/candidats",
  );
});

it("lights nothing outside the sections", () => {
  pathname.current = "/moi";
  render(<MainNav sections={sections} />);
  for (const link of screen.getAllByRole("link")) expect(link).not.toHaveAttribute("aria-current");
});

it("opens the first allowed page of a section, not its usual address", () => {
  render(<MainNav sections={allowedSections((access) => access === "reference.manage")} />);
  expect(screen.getByRole("link", { name: "Formations" })).toHaveAttribute(
    "href",
    "/formations/referentiel",
  );
});

it("shows a badge with its meaning, and none at zero", () => {
  render(<MainNav sections={sections} badges={{ aujourdhui: 1, parcours: 0 }} />);
  const nav = within(screen.getByRole("navigation", { name: "Navigation principale" }));
  expect(
    nav.getByRole("link", { name: "Aujourd'hui, 1 tâche en retard ou du jour" }),
  ).toBeInTheDocument();
  expect(nav.getByRole("link", { name: "Parcours" })).toBeInTheDocument();
});

it("marks the open section by an outline and a bolder word, not by colour alone", () => {
  pathname.current = "/parcours/candidats";
  render(<MainNav sections={sections} />);
  expect(screen.getByRole("link", { name: "Parcours" })).toHaveClass("inset-ring-ink", "font-bold");
  expect(screen.getByRole("link", { name: "Chiffres" })).not.toHaveClass("inset-ring-ink");
});
