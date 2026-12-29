import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScrollRegion } from "@/components/ui/ScrollRegion";

function widths(scroll: number, client: number) {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(scroll);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(client);
}

describe("ScrollRegion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is a named keyboard stop when its content overflows", () => {
    widths(900, 390);
    render(<ScrollRegion label="Bénévoles">tableau</ScrollRegion>);
    expect(
      screen.getByRole("region", { name: "Bénévoles (défilement au clavier)" }),
    ).toHaveAttribute("tabindex", "0");
  });

  it("adds nothing when everything fits", () => {
    widths(390, 390);
    render(<ScrollRegion label="Bénévoles">tableau</ScrollRegion>);
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByText("tableau")).not.toHaveAttribute("tabindex");
  });
});
