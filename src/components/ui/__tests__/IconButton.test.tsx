import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IconButton } from "@/components/ui/IconButton";

describe("IconButton", () => {
  it("renders a 44 px round button with its aria-label", () => {
    render(
      <IconButton aria-label="Rechercher" variant="ink">
        <svg />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Rechercher" });
    expect(button).toHaveClass("size-11", "rounded-control", "bg-action", "text-ink", "press");
  });

  it("draws the outline in ink, visible on white", () => {
    render(
      <IconButton aria-label="Fermer">
        <svg />
      </IconButton>,
    );
    expect(screen.getByRole("button")).toHaveClass("border-ink");
  });

  it("puts black on the action green for the accent variant", () => {
    render(
      <IconButton aria-label="Ajouter" variant="accent">
        <svg />
      </IconButton>,
    );
    expect(screen.getByRole("button")).toHaveClass(
      "bg-action",
      "text-ink",
      "hover:bg-action-hover",
    );
  });
});
