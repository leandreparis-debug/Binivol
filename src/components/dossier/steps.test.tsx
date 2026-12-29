import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ACTIVITY_OPTIONS } from "@/lib/dossierForms";
import { CrfStep } from "./steps";

describe("CrfStep, wished activities", () => {
  const show = (activities: string[]) => {
    const onChange = vi.fn();
    render(
      <CrfStep
        draft={{ crf: { activities } }}
        errorOf={() => undefined}
        onChange={onChange}
        ulName="UL"
      />,
    );
    return onChange;
  };

  it("offers the current choices only", () => {
    show([]);
    expect(screen.getAllByRole("checkbox")).toHaveLength(ACTIVITY_OPTIONS.length);
  });

  it("lets the candidate untick a choice that is no longer offered", async () => {
    const onChange = show(["Ancien choix", "Logistique"]);
    const old = screen.getByRole("checkbox", { name: "Ancien choix" });
    expect(old).toBeChecked();
    await userEvent.click(old);
    expect(onChange).toHaveBeenCalledWith({ activities: ["Logistique"] });
  });
});
