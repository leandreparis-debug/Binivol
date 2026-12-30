import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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

  const row = () => screen.getByTestId("account-row");
  const save = () =>
    userEvent.click(within(row()).getByRole("button", { name: "Enregistrer les fonctions" }));
  const confirm = (name: string) =>
    userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));

  it("asks before giving TOPAZE, which opens Binitenue", async () => {
    actions.updateProfilesAction.mockResolvedValue({ ok: true, data: null });
    await userEvent.click(within(row()).getByRole("checkbox", { name: /TOPAZE/ }));
    await save();
    expect(actions.updateProfilesAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Donner la fonction TOPAZE ?" });
    expect(dialog).toHaveAccessibleDescription(
      "Noa Fictive pourra aussi ouvrir Binitenue, l'application des tenues.",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(actions.updateProfilesAction).not.toHaveBeenCalled();

    await save();
    await confirm("Donner TOPAZE");
    expect(actions.updateProfilesAction).toHaveBeenCalledWith({
      userId: "u1",
      profiles: ["LASER", "TOPAZE"],
    });
  });

  it("asks before removing TOPAZE, but not for another function of the same account", async () => {
    cleanup();
    render(
      <AccountsManager
        accounts={[{ ...account, profiles: ["TOPAZE", "LASER"] }]}
        currentUserId="u0"
      />,
    );
    actions.updateProfilesAction.mockResolvedValue({ ok: true, data: null });
    await userEvent.click(within(row()).getByRole("checkbox", { name: /LASER/ }));
    await save();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.updateProfilesAction).toHaveBeenLastCalledWith({
      userId: "u1",
      profiles: ["TOPAZE"],
    });
    // The boxes are locked until the answer.
    await waitFor(() => {
      expect(within(row()).getByRole("checkbox", { name: /TOPAZE/ })).toBeEnabled();
    });

    await userEvent.click(within(row()).getByRole("checkbox", { name: /TOPAZE/ }));
    await save();
    expect(actions.updateProfilesAction).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("dialog", { name: "Retirer la fonction TOPAZE ?" }),
    ).toHaveAccessibleDescription(
      "Noa Fictive ne pourra plus ouvrir Binitenue, l'application des tenues, sauf si une délégation lui a été donnée là-bas.",
    );
    await confirm("Retirer TOPAZE");
    expect(actions.updateProfilesAction).toHaveBeenLastCalledWith({ userId: "u1", profiles: [] });
  });

  it("asks before inviting somebody with TOPAZE", async () => {
    actions.inviteAccountAction.mockResolvedValue({ ok: false, error: "Refus fictif." });
    await userEvent.type(screen.getByLabelText(/Adresse e-mail/), "sam@exemple.org");
    const functions = screen.getByRole("group", { name: "Fonctions" });
    await userEvent.click(within(functions).getByRole("checkbox", { name: /TOPAZE/ }));
    await userEvent.click(screen.getByRole("button", { name: "Inviter" }));
    expect(actions.inviteAccountAction).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Inviter avec la fonction TOPAZE ?" }),
    ).toHaveAccessibleDescription(
      "Cette personne pourra aussi ouvrir Binitenue, l'application des tenues.",
    );
    await confirm("Inviter avec TOPAZE");
    expect(actions.inviteAccountAction).toHaveBeenCalledWith({
      email: "sam@exemple.org",
      name: "",
      username: "",
      profiles: ["TOPAZE"],
    });
  });

  it("asks before deactivating, saying what happens to the tasks; not before reactivating", async () => {
    actions.setAccountActiveAction.mockResolvedValue({ ok: true, data: null });
    await userEvent.click(within(row()).getByRole("button", { name: "Désactiver" }));
    expect(actions.setAccountActiveAction).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Désactiver le compte de Noa Fictive ?" }),
    ).toHaveAccessibleDescription(
      "Son accès est coupé tout de suite. Les tâches qu'on lui a confiées reviennent à leurs auteurs. Réactiver le compte ne les lui rendra pas.",
    );
    await confirm("Désactiver le compte");
    expect(actions.setAccountActiveAction).toHaveBeenCalledWith({ userId: "u1", active: false });

    cleanup();
    render(<AccountsManager accounts={[{ ...account, active: false }]} currentUserId="u0" />);
    await userEvent.click(within(row()).getByRole("button", { name: "Réactiver" }));
    expect(actions.setAccountActiveAction).toHaveBeenLastCalledWith({ userId: "u1", active: true });
  });

  it("with TOPAZE, Enter checks the fields first, then asks", async () => {
    actions.inviteAccountAction.mockResolvedValue({ ok: false, error: "Refus fictif." });
    const functions = screen.getByRole("group", { name: "Fonctions" });
    await userEvent.click(within(functions).getByRole("checkbox", { name: /TOPAZE/ }));
    await userEvent.type(screen.getByLabelText("Nom affiché"), "Sam Fictif{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Inviter" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const email = screen.getByLabelText(/Adresse e-mail/);
    await userEvent.type(email, "sam@exemple.org{Enter}");
    expect(screen.getByRole("dialog", { name: "Inviter avec la fonction TOPAZE ?" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(actions.inviteAccountAction).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(email).toHaveFocus();
    });
    await userEvent.keyboard("{Enter}");
    await confirm("Inviter avec TOPAZE");
    expect(actions.inviteAccountAction).toHaveBeenCalledTimes(1);
  });

  it("keeps the focus on the button when the account changes state", async () => {
    actions.setAccountActiveAction.mockResolvedValue({ ok: true, data: null });
    cleanup();
    const list = (active: boolean) => (
      <AccountsManager accounts={[{ ...account, active }]} currentUserId="u0" />
    );
    const view = render(list(true));
    await userEvent.click(within(row()).getByRole("button", { name: "Désactiver" }));
    await confirm("Désactiver le compte");
    await waitFor(() => {
      expect(within(row()).getByRole("button", { name: "Désactiver" })).toHaveFocus();
    });
    view.rerender(list(false));
    const back = within(row()).getByRole("button", { name: "Réactiver" });
    expect(back).toHaveFocus();
    await userEvent.click(back);
    view.rerender(list(true));
    expect(within(row()).getByRole("button", { name: "Désactiver" })).toHaveFocus();
  });
});
