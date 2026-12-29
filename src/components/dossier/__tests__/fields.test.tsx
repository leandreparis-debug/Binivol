import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { STEP_FIELDS } from "../config";
import { ChoiceGroup, DeclaredField } from "../fields";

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

it.each(["Pays de naissance", "Pays de résidence"])(
  "%s: an empty field looks empty, the example is under it",
  (label) => {
    const def = Object.values(STEP_FIELDS)
      .flat()
      .find((f) => f.label === label);
    if (!def) throw new Error(label);
    render(<DeclaredField def={def} draft={{}} onChange={vi.fn()} today="2026-12-29" />);
    const field = screen.getByRole("textbox", { name: new RegExp(label) });
    expect(field).not.toHaveAttribute("placeholder");
    expect(field).toHaveAccessibleDescription("Par exemple : France.");
  },
);
