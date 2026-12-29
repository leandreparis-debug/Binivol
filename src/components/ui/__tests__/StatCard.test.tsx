import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatCard } from "@/components/ui/StatCard";

describe("StatCard", () => {
  it("renders the default variant on the green band", () => {
    render(
      <StatCard label="Bénévoles" value="128" delta="+4" deltaTone="up" footer="sur 30 jours" />,
    );
    expect(screen.getByText("128")).not.toHaveClass("tabular-nums");
    expect(screen.getByText("Bénévoles").closest("[data-variant]")).toHaveAttribute(
      "data-variant",
      "default",
    );
    expect(screen.getByText("Bénévoles").closest("[data-variant]")).toHaveClass("bg-band");
    // Not the band colour: the pill would vanish on the card.
    expect(screen.getByText("+4")).toHaveClass("bg-surface", "text-ink");
  });

  it("renders the highlight variant in black on the action green", () => {
    render(<StatCard variant="highlight" label="Taux" value="92 %" />);
    const card = screen.getByText("Taux").closest("[data-variant]");
    expect(card).toHaveAttribute("data-variant", "highlight");
    expect(card).toHaveClass("bg-action", "text-ink");
    expect(card?.innerHTML).not.toContain("text-white");
  });

  it("nests the icon in a decorative corner, only when there is one", () => {
    const { rerender } = render(<StatCard label="En retard" value="3" icon={<svg />} />);
    expect(screen.getByTestId("corner")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("corner").querySelector("svg")).not.toBeNull();
    rerender(<StatCard label="En retard" value="3" />);
    expect(screen.queryByTestId("corner")).toBeNull();
  });

  it("puts the arrow of a linked card in the same corner", () => {
    render(<StatCard label="Secouristes" value="40" arrow />);
    expect(screen.getByTestId("corner").querySelector("svg")).not.toBeNull();
  });

  it.each([
    ["salmon", "bg-danger-soft"],
    ["yellow", "bg-warn-soft"],
    ["lilac", "bg-lilac"],
    ["sky", "bg-sky"],
    ["green", "bg-action"],
  ] as const)("colours the icon disc: %s", (iconTone, cls) => {
    render(<StatCard label="Libellé" value="1" icon={<svg />} iconTone={iconTone} />);
    expect(screen.getByTestId("corner").querySelector("svg")?.parentElement).toHaveClass(cls);
  });

  it("uses lilac by default for the icon disc", () => {
    render(<StatCard label="Libellé" value="1" icon={<svg />} />);
    expect(screen.getByTestId("corner").querySelector("svg")?.parentElement).toHaveClass(
      "bg-lilac",
    );
  });
});
