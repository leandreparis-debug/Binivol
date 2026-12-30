import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { EmergencyContacts } from "../EmergencyContacts";

const { revealEmergencyContactsAction } = vi.hoisted(() => ({
  revealEmergencyContactsAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));
vi.mock("../actions", () => ({ revealEmergencyContactsAction }));

const paul = {
  id: "e1",
  civility: null,
  firstName: "Paul",
  lastName: "Exemple",
  relationship: "frère",
  phone1: "0639980012",
  phone2: "0639980013",
  email: "paul@exemple.test",
};
const show = () => screen.getByRole("button", { name: "Afficher la personne à prévenir" });

beforeEach(() => {
  vi.clearAllMocks();
});

it("erased once the NIVOL was added: says when and where to look, reads and offers nothing", () => {
  render(<EmergencyContacts personId="p1" erasedAt={new Date("2027-01-02T10:00:00.000Z")} />);
  expect(
    screen.getByText("Personnes à prévenir effacées le 2 janvier 2027. Regarde dans Gaia."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
  expect(revealEmergencyContactsAction).not.toHaveBeenCalled();
});

it("reads nothing before the button, then shows who to call", async () => {
  revealEmergencyContactsAction.mockResolvedValue({ ok: true, data: [paul] });
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  expect(revealEmergencyContactsAction).not.toHaveBeenCalled();
  expect(screen.getByText(/Chaque consultation est enregistrée\./)).toBeInTheDocument();

  await userEvent.click(show());
  expect(revealEmergencyContactsAction).toHaveBeenCalledExactlyOnceWith({ personId: "p1" });
  expect(await screen.findByText("Paul Exemple, frère")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "06 39 98 00 12", hidden: true })).toHaveAttribute(
    "href",
    "tel:+33639980012",
  );
  expect(screen.getAllByText("06 39 98 00 13").length).toBeGreaterThan(0);
  expect(screen.getAllByText("paul@exemple.test").length).toBeGreaterThan(0);
  expect(screen.queryByText("Aucun numéro noté.")).toBeNull();
});

it.each([
  ["nothing", null],
  ["an e-mail only", "paul@exemple.test"],
])("a contact with %s: says that no number is noted", async (_, email) => {
  const data = [{ ...paul, phone1: null, phone2: null, email }];
  revealEmergencyContactsAction.mockResolvedValue({ ok: true, data });
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  await userEvent.click(show());
  expect(await screen.findByText("Paul Exemple, frère")).toBeInTheDocument();
  expect(screen.getByText("Aucun numéro noté.")).toBeInTheDocument();
  expect(screen.queryAllByText("paul@exemple.test").length > 0).toBe(email !== null);
});

it("« Masquer » forgets the values: showing them again is a new consultation", async () => {
  revealEmergencyContactsAction.mockResolvedValue({ ok: true, data: [paul] });
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  await userEvent.click(show());
  const hide = await screen.findByRole("button", { name: "Masquer la personne à prévenir" });
  await waitFor(() => {
    expect(hide).toHaveFocus();
  });
  // While it is busy, the button does nothing.
  await waitFor(() => {
    expect(hide).not.toHaveAttribute("aria-busy");
  });
  await userEvent.click(hide);
  expect(screen.queryByText("Paul Exemple, frère")).toBeNull();
  expect(show()).toHaveFocus();
  await userEvent.click(show());
  expect(revealEmergencyContactsAction).toHaveBeenCalledTimes(2);
});

it("a refusal shows its message and no value", async () => {
  revealEmergencyContactsAction.mockResolvedValue({ ok: false, error: "Accès refusé." });
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  await userEvent.click(show());
  expect(await screen.findByRole("alert")).toHaveTextContent("Accès refusé.");
  expect(show()).toBeInTheDocument();
});

it("a lost connection is told", async () => {
  revealEmergencyContactsAction.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  await userEvent.click(show());
  expect(await screen.findByRole("alert")).toHaveTextContent("Connexion perdue. Réessaie.");
});

it("says when nobody is noted", async () => {
  revealEmergencyContactsAction.mockResolvedValue({ ok: true, data: [] });
  render(<EmergencyContacts personId="p1" erasedAt={null} />);
  await userEvent.click(show());
  expect(await screen.findByText("Aucune personne à prévenir n'est notée.")).toBeInTheDocument();
});
