import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsManager, type AccountItem } from "../AccountsManager";

const actions = vi.hoisted(() => ({
  inviteAccountAction: vi.fn(),
  issueAccessLinkAction: vi.fn(),
  setAccountActiveAction: vi.fn(),
  updateProfilesAction: vi.fn(),
}));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const HELP =
  "Elles servent à répartir les alertes et les rappels. Dans Binivole, elles ne donnent aucun droit. Dans Binitenue, TOPAZE ouvre encore l'accès.";
const account: AccountItem = {
  id: "u1",
  email: "noa@exemple.org",
  name: "Noa Fictive",
  username: "noa.f",
  hasPassword: true,
  active: true,
  lastLoginAt: null,
  profiles: ["LASER"],
};

beforeEach(() => {
  vi.clearAllMocks();
  render(<AccountsManager accounts={[account]} currentUserId="u0" />);
});

describe("/admin/comptes", () => {
  it("speaks of functions and explains that they give no right", () => {
    expect(screen.getByRole("group", { name: "Fonctions" })).toHaveAccessibleDescription(HELP);
    expect(
      screen.getByRole("group", { name: "Fonctions de Noa Fictive" }),
    ).toHaveAccessibleDescription(HELP);
    expect(document.body.textContent).not.toMatch(/profil/i);
  });

  it("invites a responsible without any function", async () => {
    actions.inviteAccountAction.mockResolvedValue({ ok: false, error: "Refus fictif." });
    await userEvent.type(screen.getByLabelText(/Adresse e-mail/), "sam@exemple.org");
    await userEvent.click(screen.getByRole("button", { name: "Inviter" }));
    expect(actions.inviteAccountAction).toHaveBeenCalledWith({
      email: "sam@exemple.org",
      name: "",
      username: "",
      profiles: [],
    });
  });

  it("removes the last function of an account", async () => {
    actions.updateProfilesAction.mockResolvedValue({ ok: true, data: null });
    const row = screen.getByTestId("account-row");
    await userEvent.click(within(row).getByRole("checkbox", { name: /LASER/ }));
    await userEvent.click(within(row).getByRole("button", { name: "Enregistrer les fonctions" }));
    expect(actions.updateProfilesAction).toHaveBeenCalledWith({ userId: "u1", profiles: [] });
    expect(await within(row).findByRole("status")).toHaveTextContent("Fonctions enregistrées.");
  });
});
