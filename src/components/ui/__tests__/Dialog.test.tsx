import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";

function Example({ className }: { className?: string }) {
  return (
    <Dialog>
      <DialogTrigger>Ouvrir</DialogTrigger>
      <DialogContent title="Nouvelle session" description="Choisis une date." className={className}>
        <input aria-label="Date" />
        <button type="button">Enregistrer</button>
      </DialogContent>
    </Dialog>
  );
}

describe("Dialog", () => {
  it("opens with its title and description, and closes with Escape or the button", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(screen.getByRole("dialog", { name: "Nouvelle session" })).toHaveAccessibleDescription(
      "Choisis une date.",
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    await userEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the focus inside, then gives it back to the trigger", async () => {
    render(
      <>
        <Example />
        <button type="button">Ailleurs</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Ouvrir" });
    await userEvent.click(trigger);
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("scrolls inside when it is taller than the screen", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(screen.getByRole("dialog")).toHaveClass("overflow-y-auto", "max-h-[90dvh]");
  });

  it("is a centred card, and a sheet at the bottom of a phone", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(screen.getByRole("dialog")).toHaveClass(
      "rounded-panel",
      "max-sm:bottom-0",
      "max-sm:rounded-t-sheet",
      "max-sm:rounded-b-none",
    );
  });

  it("lets a caller widen the card without losing the full-width sheet", async () => {
    render(<Example className="max-w-xl" />);
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-w-xl", "max-sm:max-w-none");
    expect(dialog).not.toHaveClass("max-w-lg");
  });
});
