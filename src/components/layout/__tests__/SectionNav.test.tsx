import { fireEvent, render, screen } from "@testing-library/react";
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

// Parcours draws its own tabs, with their numbers.
it.each(["/parcours/candidats", "/moi", "/admin/comptes"])("shows nothing on %s", (path) => {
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
  ["/benevoles", "Annuaire"],
  ["/benevoles/P-00001", "Annuaire"],
  ["/benevoles/P-00001/dossier", "Annuaire"],
  ["/benevoles/suivi", "Suivi"],
  ["/benevoles/competences", "Compétences"],
  ["/benevoles/missions/7", "Missions"],
  ["/formations/sessions/7", "Inscriptions"],
  ["/chiffres", "Effectifs"],
  ["/chiffres/activite/liste", "Activité"],
])("on %s, « %s » is the current tab", (path, label) => {
  show(path);
  expect(currentLabels()).toEqual([label]);
});

it("shows nothing when only one page of the section is allowed", () => {
  const sections = allowedSections((access) => access === "person.directory.read");
  expect(show("/benevoles", sections).container).toBeEmptyDOMElement();
});

it("brings the current tab into the row on load and when the screen turns", () => {
  const box = (left: number) => ({ left }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return box(this.tagName === "A" ? 400 : 0);
  });
  const scrollTo = vi.spyOn(window, "scrollTo");
  show("/benevoles/missions");
  const row = screen.getByRole("navigation", { name: "Dans cette rubrique" });
  expect(row.scrollLeft).toBe(400);
  row.scrollLeft = 0;
  // The keyboard or the bars of a phone change the height only: the row stays where the user put it.
  vi.stubGlobal("innerHeight", 300);
  fireEvent(window, new Event("resize"));
  expect(row.scrollLeft).toBe(0);
  vi.stubGlobal("innerWidth", window.innerWidth + 200);
  fireEvent(window, new Event("resize"));
  expect(row.scrollLeft).toBe(400);
  expect(scrollTo).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
