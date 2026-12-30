import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ReenterDialog } from "../ReenterDialog";

const { reenterAction } = vi.hoisted(() => ({ reenterAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../gaiaActions", () => ({ reenterAction }));

const OPEN = "Ressaisir l'adresse et la naissance";
const TYPED = {
  "Date de naissance": "1990-05-04",
  "Ville de naissance": "Naissanceville",
  "Département de naissance": "78",
  "Numéro et voie": "12 allée des Essais",
  "Code postal": "78000",
  Ville: "Villefictive",
};
const sent = {
  personId: "p1",
  birthDate: "1990-05-04",
  birthCity: "Naissanceville",
  birthDepartment: "78",
  birthCountry: "France",
  street: "12 allée des Essais",
  addressComplement: "",
  postalCode: "78000",
  city: "Villefictive",
  country: "France",
  confirmed: false,
};
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}( \\*)?$`));
const button = (name: string) => screen.getByRole("button", { name });
const onSaved = vi.fn();

async function open() {
  render(<ReenterDialog personId="p1" onSaved={onSaved} />);
  await userEvent.click(button(OPEN));
  return screen.getByRole("dialog");
}
async function fill() {
  for (const [label, value] of Object.entries(TYPED)) await userEvent.type(field(label), value);
}

beforeEach(() => {
  onSaved.mockReset();
  reenterAction.mockReset().mockResolvedValue({ ok: true, data: null });
});

it("says that the answers are replaced for good, and that the signed PDF stays", async () => {
  const dialog = await open();
  expect(dialog).toHaveTextContent(
    "L'adresse et la naissance saisies ici remplacent pour de bon celles de la fiche et du dossier.",
  );
  expect(dialog).toHaveTextContent("Le PDF signé ne change pas.");
});

it("sends everything once, closes and says so", async () => {
  await open();
  await fill();
  await userEvent.dblClick(button("Enregistrer"));
  expect(reenterAction).toHaveBeenCalledExactlyOnceWith(sent);
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(onSaved).toHaveBeenCalledOnce();
});

it("each error is under its field, and what was typed stays", async () => {
  reenterAction.mockResolvedValue({
    ok: false,
    error: "Certaines valeurs sont invalides.",
    fieldErrors: { postalCode: ["Code postal français : 5 chiffres."] },
  });
  await open();
  await fill();
  await userEvent.click(button("Enregistrer"));
  await waitFor(() => {
    expect(field("Code postal")).toHaveAccessibleDescription("Code postal français : 5 chiffres.");
  });
  expect(field("Numéro et voie")).toHaveValue("12 allée des Essais");
});

it("closed, nothing stays: not in the form, not in the browser", async () => {
  const kept = vi.spyOn(Storage.prototype, "setItem");
  await open();
  await fill();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(button(OPEN));
  for (const label of Object.keys(TYPED)) expect(field(label)).toHaveValue("");
  for (const input of screen.getByRole("dialog").querySelectorAll("input"))
    expect(input).toHaveAttribute("autocomplete", "off");
  expect(kept).not.toHaveBeenCalled();
});

const QUESTION = "Elle était majeure, cette date la rend mineure. Vérifie, puis confirme.";
const doubt = { ok: false, error: QUESTION, code: "MINORITY_TO_CONFIRM" };

it("adult or minor changed: a question, « Oui » sends the same values confirmed", async () => {
  reenterAction.mockResolvedValueOnce(doubt);
  await open();
  await fill();
  await userEvent.click(button("Enregistrer"));
  const question = await screen.findByRole("group", { name: "Cette date est-elle la bonne ?" });
  expect(question).toHaveTextContent("Elle était majeure, cette date la rend mineure.");
  expect(question).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  await userEvent.click(button("Oui, enregistrer"));
  expect(reenterAction).toHaveBeenLastCalledWith({ ...sent, confirmed: true });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("« Corriger la date » goes back to the field; another date is asked about again", async () => {
  reenterAction.mockResolvedValue(doubt);
  await open();
  await fill();
  await userEvent.click(button("Enregistrer"));
  await userEvent.click(await screen.findByRole("button", { name: "Corriger la date" }));
  expect(field("Date de naissance")).toHaveFocus();
  expect(screen.queryByRole("group", { name: /Cette date/ })).toBeNull();
  await userEvent.click(button("Enregistrer"));
  expect(reenterAction).toHaveBeenLastCalledWith(sent);
  // A field changed under the question: the answer was not about these values.
  await screen.findByRole("group", { name: /Cette date/ });
  await userEvent.type(field("Ville"), "x");
  expect(screen.queryByRole("button", { name: "Oui, enregistrer" })).toBeNull();
});
