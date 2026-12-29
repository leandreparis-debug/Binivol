import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isActivePath } from "@/components/layout/activePath";
import { TabNav } from "@/components/person/TabNav";
import { SectionTabs } from "@/components/ui/SectionTabs";
import { appRoutes } from "@/components/layout/__tests__/appRoutes";
import {
  allowedSections,
  SECTIONS,
  sectionOf,
  type SectionKey,
} from "@/components/layout/sections";

const pathname = vi.hoisted(() => ({ current: "/rappels/regles" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

/** The labels of the current tabs of a section, every page allowed, on this path. */
function currentTabs(path: string, key: SectionKey | null = sectionOf(path)): string[] {
  pathname.current = path;
  const pages = allowedSections(() => true).find((s) => s.key === key)?.pages ?? [];
  const { container, unmount } = render(<SectionTabs label="Rubrique" items={pages} />);
  const current = [...container.querySelectorAll("[aria-current=page]")].map((a) => a.textContent);
  unmount();
  return current;
}

/** One tab is current, white on the green rail; the others stay plain. */
function expectRail(label: string, current: string) {
  const nav = screen.getByRole("navigation", { name: label });
  expect(within(nav).getByRole("list")).toHaveClass("bg-band", "rounded-[26px]");
  const active = within(nav)
    .getAllByRole("link")
    .filter((l) => l.getAttribute("aria-current") === "page");
  expect(active.map((l) => l.textContent)).toEqual([current]);
  expect(active[0]).toHaveClass("bg-surface", "inset-ring-ink", "font-bold", "min-h-11");
  for (const link of within(nav).getAllByRole("link")) {
    if (link !== active[0]) expect(link).not.toHaveClass("inset-ring-ink");
  }
}

describe("tab rails", () => {
  it("SectionTabs marks the tab of the current path", () => {
    render(
      <SectionTabs
        label="Rappels"
        items={[
          { href: "/rappels", label: "Liste", exact: true },
          { href: "/rappels/regles", label: "Règles" },
        ]}
      />,
    );
    expectRail("Rappels", "Règles");
  });

  it("TabNav marks the active tab", () => {
    render(
      <TabNav
        label="Sections de la fiche"
        active="suivi"
        tabs={[
          { key: "apercu", label: "Aperçu", href: "?onglet=apercu" },
          { key: "suivi", label: "Suivi", href: "?onglet=suivi" },
        ]}
      />,
    );
    expectRail("Sections de la fiche", "Suivi");
  });
});

describe("one current tab", () => {
  it.each([
    ["/benevoles", "Annuaire"],
    ["/benevoles/P-00001", "Annuaire"],
    ["/benevoles/P-00001/dossier", "Annuaire"],
    ["/benevoles/missions", "Missions"],
    ["/benevoles/missions/x", "Missions"],
    ["/benevoles/missions/x/modifier", "Missions"],
    ["/benevoles/missions-x", "Annuaire"],
    ["/parcours/candidats", "Candidats"],
    ["/parcours/stagiaires/P-00001", "Stagiaires"],
    ["/formations", "Inscriptions"],
    ["/formations/sessions/7", "Inscriptions"],
    ["/formations/a-inscrire", "À inscrire"],
    ["/formations/referentiel", "Référentiel"],
  ])("on %s, only « %s »", (path, label) => {
    expect(currentTabs(path)).toEqual([label]);
  });

  // The old addresses only redirect: they never show their rail.
  const REDIRECTS = [
    "/formations/saisie",
    "/formations/attente",
    "/formations/trouver",
    "/formations/matrice",
    "/candidats/suivi",
  ];
  const addresses = appRoutes()
    .filter((route) => !REDIRECTS.includes(route))
    .map((route) => route.replace(/\[\w+\]/g, "x"));

  it.each(SECTIONS.map((s) => [s.label, s.key] as const))(
    "every page of « %s » has exactly one",
    (_, key) => {
      const mine = addresses.filter((path) => sectionOf(path) === key);

      expect(mine).not.toEqual([]);
      expect(mine.filter((path) => currentTabs(path, key).length !== 1)).toEqual([]);
    },
  );
});

describe("isActivePath", () => {
  it("matches the home route exactly", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/benevoles", "/")).toBe(false);
  });
  it("matches sections and their sub-routes", () => {
    expect(isActivePath("/benevoles", "/benevoles")).toBe(true);
    expect(isActivePath("/benevoles/42", "/benevoles")).toBe(true);
    expect(isActivePath("/benevoles-archives", "/benevoles")).toBe(false);
  });
});
