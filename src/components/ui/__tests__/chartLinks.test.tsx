import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "@/components/ui/BarChart";
import { FlowChart } from "@/components/ui/FlowChart";
import { MonthChart } from "@/components/ui/MonthChart";

describe("charts whose figures open their lists", () => {
  it("FlowChart links the figures of its table to their lists", () => {
    render(
      <FlowChart
        title="Mouvements"
        data={[
          {
            label: "nov. 2026",
            arrivals: 2,
            departures: 1,
            arrivalsHref: "/liste?a",
            departuresHref: "/liste?d",
          },
        ]}
      />,
    );
    screen.getByText("Voir les données").closest("details")?.setAttribute("open", "");
    const arrivals = screen.getByRole("link", { name: "2 arrivées, nov. 2026" });
    expect(arrivals).toHaveAttribute("href", "/liste?a");
    expect(arrivals).toHaveClass("min-h-11", "min-w-11");
    expect(screen.getByRole("link", { name: "1 départ, nov. 2026" })).toHaveAttribute(
      "href",
      "/liste?d",
    );
  });

  it("FlowChart draws no bar at 0, and keeps the others in their place", () => {
    const { container } = render(
      <FlowChart
        title="Mouvements"
        data={[
          { label: "oct. 2026", arrivals: 0, departures: 2 },
          { label: "nov. 2026", arrivals: 0, departures: 0, current: true },
        ]}
      />,
    );
    expect(container.querySelectorAll("[data-slot]")).toHaveLength(4);
    const bars = container.querySelectorAll("[data-bar]");
    expect(bars).toHaveLength(1);
    expect(bars[0]).toHaveClass("bg-hatch-ink");
  });

  it("BarChart with addresses: each bar is a link that says its value, without a second table", () => {
    render(
      <BarChart
        title="Ancienneté"
        primaryLabel="personnes"
        unit={["personne", "personnes"]}
        data={[
          { label: "< 1 an", primary: 1, href: "/liste?un" },
          { label: "1 à 3 ans", primary: 4, note: "note", href: "/liste?trois" },
        ]}
      />,
    );
    const first = screen.getByRole("link", { name: "< 1 an : 1 personne" });
    expect(first).toHaveAttribute("href", "/liste?un");
    expect(first).toHaveClass("min-h-11");
    expect(screen.getByRole("link", { name: "1 à 3 ans note : 4 personnes" })).toBeVisible();
    expect(screen.queryByText("Voir les données")).toBeNull();
  });
});

describe("MonthChart of a state", () => {
  it("a state at the end of each month is never added up", () => {
    render(
      <MonthChart
        snapshot
        title="Secouristes"
        series={["Secouristes"]}
        unit={["personne", "personnes"]}
        months={[
          { label: "sept. 2026", values: [4] },
          { label: "oct. 2026", values: [1] },
          { label: "nov. 2026", values: [2], current: true },
        ]}
      />,
    );
    const figure = screen.getByRole("figure");
    expect(figure).toHaveTextContent(
      "De 4 personnes (sept. 2026) à 2 personnes (nov. 2026). Mois le plus haut : sept. 2026, 4 personnes.",
    );
    expect(figure).not.toHaveTextContent("sur la période");
    const rows = within(screen.getByRole("table", { hidden: true })).getAllByRole("row", {
      hidden: true,
    });
    expect(rows.map((r) => r.children[0]?.textContent)).toEqual([
      "Mois",
      "sept. 2026",
      "oct. 2026",
      "nov. 2026 (aujourd'hui)",
    ]);
  });
});
