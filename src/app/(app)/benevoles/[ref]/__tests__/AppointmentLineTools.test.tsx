import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { AppointmentLineTools } from "../TrainingTabTools";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../appointmentActions", () => ({}));
vi.mock("../../../formations/actions", () => ({}));

it.each(["Terminer CI", "Annuler CI"])(
  "« %s » says it opens a window, and gets the focus back when it closes",
  async (name) => {
    render(<AppointmentLineTools id="a1" label="CI" today="2026-12-29" />);
    const button = screen.getByRole("button", { name });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    await userEvent.click(button);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(button).toHaveFocus();
    });
  },
);
