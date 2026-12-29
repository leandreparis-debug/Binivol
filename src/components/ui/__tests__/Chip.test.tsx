import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Chip, chipToneClasses } from "@/components/ui/Chip";
import type { Tone } from "@/lib/status";

describe("Chip", () => {
  it("writes black on every tone but ink", () => {
    for (const [tone, classes] of Object.entries(chipToneClasses)) {
      expect(classes.split(" "), tone).toContain(tone === "ink" ? "text-white" : "text-ink");
    }
    expect(new Set(Object.values(chipToneClasses)).size).toBe(6);
  });

  it.each(Object.keys(chipToneClasses) as Tone[])("renders the %s tone", (tone) => {
    render(<Chip tone={tone}>Libellé</Chip>);
    const chip = screen.getByText("Libellé");
    for (const cls of chipToneClasses[tone].split(" ")) expect(chip).toHaveClass(cls);
  });
});
