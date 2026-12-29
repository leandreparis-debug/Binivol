import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChoiceGroup } from "../fields";

describe("ChoiceGroup", () => {
  it("shows the chosen answer in black on the action green, ringed in ink", () => {
    render(
      <ChoiceGroup
        legend="Un traitement ?"
        name="t"
        value="yes"
        options={[
          { value: "yes", label: "Oui" },
          { value: "no", label: "Non" },
        ]}
        onChange={vi.fn()}
        error="Choisis une réponse"
      />,
    );
    expect(screen.getByText("Oui")).toHaveClass("bg-action", "text-ink", "border-ink");
    expect(screen.getByText("Non")).toHaveClass("bg-band", "border-transparent");
    expect(screen.getByRole("radio", { name: "Oui" })).toBeChecked();
    expect(screen.getByRole("alert")).toHaveClass("bg-danger-soft", "text-ink");
  });
});
