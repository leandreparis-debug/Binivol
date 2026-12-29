import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "@/components/ui/BarChart";
import { HatchedBarChart } from "@/components/ui/HatchedBarChart";
import { DeadlineBar } from "@/components/person/DeadlineBar";
import { DotMatrix } from "@/components/ui/DotMatrix";
import { FlowChart } from "@/components/ui/FlowChart";
import { MonthChart, type MonthChartProps } from "@/components/ui/MonthChart";

describe("charts: every mark is visible on white (ink fill, ink stripes or ink outline)", () => {
  it("DotMatrix outlines the pale dots in ink", () => {
    render(
      <DotMatrix
        title="Présences"
        columns={["L", "M", "M"]}
        rows={[{ label: "Camille", cells: ["empty", "hatched", "filled"] }]}
      />,
    );
    expect(screen.getByRole("img", { name: "Absent" })).toHaveClass("border-ink");
    expect(screen.getByRole("img", { name: "Partiel" })).toHaveClass("border-ink");
    expect(screen.getByRole("img", { name: "Présent" })).toHaveClass("bg-ink");
  });

  it("BarChart stripes the secondary series in ink, apart from its pale track", () => {
    const { container } = render(
      <BarChart
        title="Fidélisation"
        primaryLabel="restés"
        secondaryLabel="partis"
        data={[{ label: "2024", primary: 3, secondary: 2 }]}
      />,
    );
    expect(container.querySelector("pattern line")).toHaveClass("stroke-ink");
    expect(container.querySelector("pattern rect")).toHaveClass("fill-action");
  });

  it("parts the striped series from the ink one with a white gap", () => {
    const data = [{ label: "2024", primary: 3, secondary: 2 }];
    const labels = { title: "Fidélisation", primaryLabel: "restés", secondaryLabel: "partis" };
    const bars = render(<BarChart {...labels} data={data} />);
    expect(bars.container.querySelector("[data-gap]")).toHaveClass("fill-surface");
    const stacked = render(<HatchedBarChart {...labels} data={data} />);
    expect(stacked.container.querySelector(".rounded-t-bar.bg-hatch-accent")).toHaveClass(
      "border-b-2",
      "border-surface",
    );
  });

  it("DeadlineBar parts its segments with ink lines, late ones in salmon", () => {
    render(<DeadlineBar counts={{ ok: 2, soon: 1, expired: 1, none: 0 }} />);
    const segments = [...screen.getByRole("img").children];
    expect(segments).toHaveLength(3);
    for (const s of segments) expect(s).toHaveClass("border-r", "border-ink", "last:border-r-0");
    expect(segments[2]).toHaveClass("bg-danger-soft");
  });

  it("FlowChart outlines the current month in ink", () => {
    const { container } = render(
      <FlowChart
        title="Mouvements"
        data={[{ label: "déc. 2026", arrivals: 2, departures: 1, current: true }]}
      />,
    );
    const current = container.querySelectorAll(".bg-action");
    expect(current).toHaveLength(2); // the bar and its legend
    for (const mark of current) expect(mark).toHaveClass("border", "border-ink");
  });

  it("FlowChart names the months by their initial on a phone, never cut", () => {
    render(
      <FlowChart title="Mouvements" data={[{ label: "sept. 2026", arrivals: 2, departures: 1 }]} />,
    );
    expect(screen.getByText("S")).toHaveClass("sm:hidden");
    expect(screen.getByText("sept.")).toHaveClass("max-sm:hidden");
  });
});

describe("MonthChart", () => {
  const TYPES = ["Postes", "Réseaux", "Urgences", "Autres"];
  const months = [
    { label: "sept. 2026", values: [2, 1, 1, 0], href: "/liste?mois=2026-09" },
    { label: "oct. 2026", values: [0, 0, 0, 0] },
    { label: "nov. 2026", values: [1, 0, 0, 1], current: true, href: "/liste?mois=2026-11" },
  ];
  const chart = (over: Partial<MonthChartProps> = {}) =>
    render(
      <MonthChart
        title="Missions par mois"
        months={months}
        series={TYPES}
        unit={["mission", "missions"]}
        {...over}
      />,
    );
  const rows = () =>
    within(screen.getByRole("table", { hidden: true }))
      .getAllByRole("row", { hidden: true })
      .map((r) => [...r.children].map((c) => c.textContent));

  it("each series has its own pattern and its name in the legend", () => {
    const { container } = chart();
    const legend = [...container.querySelectorAll("[data-legend]")];
    expect(legend.map((l) => l.textContent)).toEqual(TYPES);
    const patternOf = (el: Element | null) => el?.getAttribute("data-pattern");
    const patterns = legend.map((l) => patternOf(l.querySelector("[data-pattern]")));
    expect(new Set(patterns).size).toBe(4);
    // Stacked bottom to top in the order of the series, the empty one left out.
    const [september] = container.querySelectorAll("[data-month]");
    const marks = [...(september?.querySelectorAll("[data-pattern]") ?? [])];
    expect(marks.map(patternOf)).toEqual(patterns.slice(0, 3));
    expect(marks[0]?.parentElement).toHaveClass("flex-col-reverse");
    // Every mark carries ink: a fill, stripes or an outline.
    for (const mark of container.querySelectorAll("[data-pattern]")) {
      expect(mark.className).toMatch(/\b(bg-ink|bg-hatch-ink|border-ink)\b/);
    }
  });

  it("the table holds every value and the total", () => {
    chart();
    expect(rows()).toEqual([
      ["Mois", "Total", ...TYPES],
      ["sept. 2026", "4 missions, sept. 2026", "2", "1", "1", "0"],
      ["oct. 2026", "0", "0", "0", "0", "0"],
      ["nov. 2026 (en cours)", "2 missions, nov. 2026", "1", "0", "0", "1"],
      ["Période", "6", "3", "1", "1", "1"],
    ]);
    screen.getByText("Voir les données").closest("details")?.setAttribute("open", "");
    const link = screen.getByRole("link", { name: "4 missions, sept. 2026" });
    expect(link).toHaveAttribute("href", "/liste?mois=2026-09");
    expect(link).toHaveClass("min-h-11", "min-w-11");
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("sums the chart up in one sentence, the bars hidden from screen readers", () => {
    const { container } = chart();
    expect(screen.getByRole("figure")).toHaveTextContent(
      "6 missions sur la période. Mois le plus haut : sept. 2026, 4 missions. Mois en cours : nov. 2026, 2 missions.",
    );
    const bars = container.querySelectorAll("[data-month]");
    expect(bars).toHaveLength(3);
    for (const bar of bars) {
      expect(bar.closest("[aria-hidden]")).not.toBeNull();
      expect(bar.querySelector("a")).toBeNull();
    }
    expect([...bars].map((b) => b.textContent)).toEqual(["4", "0", "2"]);
  });

  it("an empty period says so: Rien à montrer sur cette période.", () => {
    const nothing = [{ label: "oct. 2026", values: [0, 0, 0, 0] }];
    for (const none of [[], nothing]) {
      const { unmount } = chart({ months: none });
      expect(screen.getByRole("heading", { name: "Missions par mois" })).toBeInTheDocument();
      expect(screen.getByText("Rien à montrer sur cette période.")).toBeInTheDocument();
      expect(screen.queryByRole("table", { hidden: true })).toBeNull();
      unmount();
    }
  });

  it("one series shows no legend", () => {
    const { container } = chart({
      series: ["Heures"],
      unit: ["heure", "heures"],
      months: [{ label: "nov. 2026", values: [1234.52] }],
    });
    expect(container.querySelector("[data-legend]")).toBeNull();
    expect(rows()[0]).toEqual(["Mois", "Heures"]);
    expect(rows()[1]?.[1]).toBe((1234.5).toLocaleString("fr-FR"));
  });

  it("keeps a low bar high enough for its segments and gaps, below its total", () => {
    const { container } = chart({
      months: [
        { label: "sept. 2026", values: [300, 0, 0, 0] },
        { label: "oct. 2026", values: [8, 3, 0, 1] },
        { label: "nov. 2026", values: [0, 0, 0, 0] },
      ],
    });
    const heights = [...container.querySelectorAll<HTMLElement>("[data-month] > div")].map(
      (bar) => bar.style.minHeight,
    );
    // 4 px per segment and 2 px per gap.
    expect(heights).toEqual(["4px", "16px", "0px"]);
  });

  it("fills the bar even when the values add up to less than 1", () => {
    const { container } = chart({ months: [{ label: "oct. 2026", values: [0.25, 0.25, 0, 0] }] });
    const grow = [...container.querySelectorAll<HTMLElement>("[data-month] [data-pattern]")].map(
      (mark) => Number(mark.style.flexGrow),
    );
    expect(grow).toEqual([50, 50]);
  });

  it("shortens the totals from 1 000 on a phone only, the table and the sentence stay exact", () => {
    const { container } = chart({
      series: ["Heures"],
      unit: ["heure", "heures"],
      months: [
        { label: "sept. 2026", values: [1234.5] },
        { label: "oct. 2026", values: [12345] },
        { label: "nov. 2026", values: [999.7] },
        { label: "déc. 2026", values: [320] },
      ],
    });
    const totals = [...container.querySelectorAll("[data-month]")];
    const shown = (hidden: string) =>
      totals.map((t) => t.querySelector(`.${CSS.escape(hidden)}`)?.textContent);
    expect(shown("sm:hidden")).toEqual(["1,2\u00a0k", "12\u00a0k", "1\u00a0k", undefined]);
    expect(shown("max-sm:hidden")).toEqual([
      ...[1235, 12345, 1000].map((n) => n.toLocaleString("fr-FR")),
      undefined,
    ]);
    expect(totals[3]).toHaveTextContent(/^320$/);
    const exact = (12345).toLocaleString("fr-FR");
    expect(rows()[2]?.[1]).toBe(exact);
    expect(container.querySelector("figcaption")?.textContent).toContain(
      `oct. 2026, ${exact} heures`,
    );
  });

  it("a series keeps the pattern given to it, alone or not", () => {
    const patterns = (el: HTMLElement) =>
      [...el.querySelectorAll("[data-pattern]")].map((m) => m.getAttribute("data-pattern"));
    const alone = chart({
      series: ["Réseaux"],
      patterns: ["green"],
      months: [{ label: "nov. 2026", values: [2] }],
    });
    expect(patterns(alone.container)).toEqual(["green"]);
    expect(alone.container.querySelector("[data-legend]")).toBeNull();
    alone.unmount();
    const two = chart({
      series: ["Urgences", "Autres"],
      patterns: ["hatched", "dotted"],
      months: [{ label: "nov. 2026", values: [2, 1] }],
    });
    // The bar, then the legend.
    expect(patterns(two.container)).toEqual(["hatched", "dotted", "hatched", "dotted"]);
  });

  it("names the months by their initial on a phone, the current one in bold", () => {
    chart();
    expect(screen.getByText("S")).toHaveClass("sm:hidden");
    expect(screen.getByText("sept.")).toHaveClass("max-sm:hidden");
    expect(screen.getByText("nov.").parentElement).toHaveClass("font-bold");
    expect(screen.getByText("sept.").parentElement).not.toHaveClass("font-bold");
  });
});
