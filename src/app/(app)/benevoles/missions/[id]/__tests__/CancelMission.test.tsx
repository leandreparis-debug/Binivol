import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { CancelMission } from "../CancelMission";

const actions = vi.hoisted(() => ({ cancelMissionAction: vi.fn() }));
vi.mock("../../actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const click = () => userEvent.click(screen.getByRole("button", { name: "Annuler la mission" }));

beforeEach(async () => {
  vi.clearAllMocks();
  actions.cancelMissionAction.mockResolvedValue({ ok: true, data: null });
  render(<CancelMission missionId="m1" />);
  await click();
});

it("says what is lost, asks for no name, then sends the reason", async () => {
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
    "Les présences ne compteront plus. Tu ne pourras pas revenir en arrière.",
  );
  const reason = screen.getByRole("textbox", { name: /Motif/ });
  expect(reason).toBeRequired();
  expect(reason).toHaveAccessibleDescription("Ne mets pas de nom de personne ici.");
  await userEvent.type(reason, "Tournoi reporté");
  await click();
  expect(actions.cancelMissionAction).toHaveBeenCalledExactlyOnceWith({
    missionId: "m1",
    reason: "Tournoi reporté",
  });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

it("a missing reason is said on its field, and the dialog stays open", async () => {
  actions.cancelMissionAction.mockResolvedValue({
    ok: false,
    error: "Certaines valeurs sont invalides.",
    fieldErrors: { reason: ["Le motif est obligatoire."] },
  });
  await click();
  await waitFor(() => {
    expect(screen.getByRole("textbox", { name: /Motif/ })).toHaveAccessibleDescription(
      /Le motif est obligatoire\./,
    );
  });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
