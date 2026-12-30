import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { MissionCandidate } from "@/server/services/missions";
import { AddPeopleForm } from "../[id]/inscrire/AddPeopleForm";

const { registerPeopleAction, replace } = vi.hoisted(() => ({
  registerPeopleAction: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("../actions", () => ({ registerPeopleAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace }) }));

const active = { status: "ACTIVE", leftAt: null } as const;
const people: MissionCandidate[] = [
  { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Adam", ...active },
  { id: "p2", ref: "P-00002", firstName: "Louise", lastName: "Martel", ...active },
];
const form = (
  <AddPeopleForm
    missionId="m1"
    date={new Date("2026-12-28T00:00:00.000Z")}
    people={people}
    today="2026-12-29"
  />
);

beforeEach(() => {
  vi.clearAllMocks();
});

it("adds the people chosen once, then goes back to the mission", async () => {
  registerPeopleAction.mockResolvedValue({ ok: true, data: { added: 2 } });
  render(form);
  expect(screen.getByRole("group", { name: "Qui était là ?" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ajouter des personnes" })).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
  expect(screen.getByRole("button", { name: "Ajouter 1 personne" })).toBeEnabled();
  await userEvent.click(screen.getByRole("checkbox", { name: "Louise Martel" }));
  await userEvent.dblClick(screen.getByRole("button", { name: "Ajouter 2 personnes" }));
  // Still locked while the mission is opening.
  await userEvent.click(screen.getByRole("button", { name: "Ajouter 2 personnes" }));
  expect(registerPeopleAction).toHaveBeenCalledTimes(1);
  expect(registerPeopleAction).toHaveBeenCalledWith({ missionId: "m1", personIds: ["p1", "p2"] });
  expect(replace).toHaveBeenCalledWith("/benevoles/missions/m1");
});

it("keeps the choice after a refusal", async () => {
  const error = "Cette personne ne peut pas être ajoutée à cette mission.";
  registerPeopleAction.mockResolvedValue({ ok: false, error });
  render(form);
  await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
  await userEvent.click(screen.getByRole("button", { name: "Ajouter 1 personne" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(error);
  expect(screen.getByRole("checkbox", { name: "Anne Adam" })).toBeChecked();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Ajouter 1 personne" })).toBeEnabled();
  });
  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveFocus();
  });
});
