import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { GearDialog } from "../GearDialog";

const { setGearAction } = vi.hoisted(() => ({ setGearAction: vi.fn() }));
vi.mock("../actions", () => ({ setGearAction }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));

/** Opened by a line of another list. */
const show = () => {
  const [onOpenChange, onSaved, onReloaded] = [vi.fn(), vi.fn(), vi.fn()];
  render(
    <GearDialog
      personId="p1"
      name="Louise Fictif"
      gear={{ state: "PLANNED", on: "2026-11-02" }}
      today="2026-11-04"
      control={{ open: true, onOpenChange, onCloseAutoFocus: vi.fn() }}
      onSaved={onSaved}
      onReloaded={onReloaded}
    />,
  );
  return { onOpenChange, onSaved, onReloaded };
};
const save = () => userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

beforeEach(() => {
  vi.clearAllMocks();
  setGearAction.mockResolvedValue({ ok: true, data: null });
});

it("has no button of its own, sends what the line showed, and tells the list what was saved", async () => {
  const { onOpenChange, onSaved } = show();
  expect(screen.queryByRole("button", { name: /^Valider/ })).toBeNull();
  await save();
  expect(setGearAction).toHaveBeenCalledExactlyOnceWith({
    personId: "p1",
    step: "DONE",
    on: "2026-11-02",
    seen: { state: "PLANNED", on: "2026-11-02" },
  });
  expect(onSaved).toHaveBeenCalledExactlyOnceWith("Découverte du matériel faite, Louise Fictif.");
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("says when it is a new date, or none", async () => {
  const { onSaved } = show();
  await userEvent.click(screen.getByRole("radio", { name: "Prévue" }));
  await userEvent.type(screen.getByLabelText(/Prévue le/), "2026-11-20");
  await save();
  expect(onSaved).toHaveBeenLastCalledWith("Nouvelle date enregistrée pour Louise Fictif.");
  await userEvent.click(screen.getByRole("button", { name: "Effacer la date" }));
  expect(onSaved).toHaveBeenLastCalledWith("Date effacée pour Louise Fictif.");
});

it("after « Recharger », lets the list decide", async () => {
  setGearAction.mockResolvedValue({ ok: false, error: "Changé entre-temps. Recharge la page." });
  const { onReloaded } = show();
  await save();
  await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
  await waitFor(() => {
    expect(onReloaded).toHaveBeenCalledOnce();
  });
});
