import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Checkbox } from "@/components/ui/Checkbox";

describe("Checkbox", () => {
  it("has a black border, and a black tick on the action green once ticked", () => {
    render(<Checkbox label="J'accepte" />);
    const box = screen.getByRole("checkbox", { name: "J'accepte" }).nextElementSibling;
    expect(box).toHaveClass("border-ink", "text-ink", "peer-checked:bg-action");
    expect(box).not.toHaveClass("text-white");
  });
});
