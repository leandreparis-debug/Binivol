import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isActivePath } from "@/components/layout/activePath";
import { TabNav } from "@/components/person/TabNav";
import { SectionTabs } from "@/components/ui/SectionTabs";

vi.mock("next/navigation", () => ({ usePathname: () => "/rappels/regles" }));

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
