import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SectionNav } from "../SectionNav";
import { allowedSections } from "../sections";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

const show = (path: string, sections = allowedSections(() => true)) => {
  pathname.current = path;
  return render(<SectionNav sections={sections} />);
};
const currentLabels = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);

it.each(["/candidats", "/chiffres", "/moi", "/admin/comptes"])("shows nothing on %s", (path) => {
  expect(show(path).container).toBeEmptyDOMElement();
});

it("shows the six pages of Aujourd'hui, the open one current", () => {
  show("/rappels");
  expect(screen.getByRole("navigation", { name: "Dans cette rubrique" })).toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(6);
  expect(currentLabels()).toEqual(["Rappels"]);
});

it.each([
  ["/", "En bref"],
  ["/a-faire/confiees", "Confiées"],
  ["/candidats/suivi", "Suivi"],
  ["/formations/sessions/7", "Inscriptions"],
])("on %s, « %s » is the current tab", (path, label) => {
  show(path);
  expect(currentLabels()).toEqual([label]);
});

it("shows nothing when only one page of the section is allowed", () => {
  const sections = allowedSections((access) => access === "person.directory.read");
  expect(show("/benevoles", sections).container).toBeEmptyDOMElement();
});
