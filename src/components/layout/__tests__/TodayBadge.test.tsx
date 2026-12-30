import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BottomNav } from "../BottomNav";
import { MainNav } from "../MainNav";
import { TodayBadge, TodayBadgeProvider, type LateCount } from "../TodayBadge";
import type { AllowedSection } from "../sections";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const sections = [
  { key: "aujourdhui", label: "Aujourd'hui", href: "/" },
  { key: "parcours", label: "Parcours", href: "/parcours" },
] as AllowedSection[];

/** The layout, kept by Next during a soft navigation, and the page inside. */
const app = (layout: LateCount, page: LateCount | null) => (
  <TodayBadgeProvider layout={layout}>
    <MainNav sections={sections} badges={{ parcours: 1 }} />
    <BottomNav sections={sections} badges={{ parcours: 1 }} />
    {page ? <TodayBadge count={page.late ?? 0} at={page.at} /> : <p>Autre page</p>}
  </TodayBadgeProvider>
);
const names = () => screen.getAllByRole("link", { name: /^Aujourd'hui/ }).map((a) => a.textContent);
const said = (n: number) => `${String(n)} chose${n > 1 ? "s" : ""} en retard`;
const expectBadge = (n: number) => {
  expect(names()).toHaveLength(2);
  for (const name of names()) {
    if (n === 0) expect(name).not.toContain("en retard");
    else expect(name).toContain(said(n));
  }
};

describe("the badge after a soft navigation", () => {
  it("both menus say what the layout counted", () => {
    render(app({ late: 4, at: 1 }, null));
    expectBadge(4);
    expect(screen.getAllByRole("link", { name: /1 relance en retard/ })).toHaveLength(2);
  });

  it("the page gives its own count, and it stays on the next page", () => {
    const layout = { late: 4, at: 1 };
    const view = render(app(layout, null));
    view.rerender(app(layout, { late: 3, at: 2 }));
    expectBadge(3);
    view.rerender(app(layout, null));
    expectBadge(3);
  });

  it("a layout computed since wins, even with the number it had before", () => {
    const view = render(app({ late: 4, at: 1 }, { late: 3, at: 2 }));
    view.rerender(app({ late: 4, at: 1 }, null));
    view.rerender(app({ late: 4, at: 3 }, null));
    expectBadge(4);
  });

  it("on screen, the counter of the page always wins: the two are never different", () => {
    // « Back » shows the page as it was.
    render(app({ late: 2, at: 9 }, { late: 5, at: 2 }));
    expectBadge(5);
  });

  it("the layout failed: no badge, until the page counts", () => {
    const layout = { late: null, at: 1 };
    const view = render(app(layout, null));
    expectBadge(0);
    view.rerender(app(layout, { late: 1, at: 2 }));
    expectBadge(1);
  });
});
