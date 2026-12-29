import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "@/components/ui/BarChart";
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
});
