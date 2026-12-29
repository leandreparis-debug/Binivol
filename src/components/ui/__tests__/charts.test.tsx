import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "@/components/ui/BarChart";
import { HatchedBarChart } from "@/components/ui/HatchedBarChart";
import { DeadlineBar } from "@/components/person/DeadlineBar";
import { DotMatrix } from "@/components/ui/DotMatrix";
import { FlowChart } from "@/components/ui/FlowChart";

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
