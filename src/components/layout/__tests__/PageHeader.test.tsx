import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "../PageHeader";

describe("PageHeader", () => {
  it("shows the overline above the title, as written", () => {
    render(<PageHeader title="Bonjour Alex" overline="mardi 29 décembre" />);
    const overline = screen.getByText("mardi 29 décembre");
    expect(overline).not.toHaveClass("uppercase");
    expect(overline.nextElementSibling).toBe(screen.getByRole("heading", { level: 1 }));
  });
});
