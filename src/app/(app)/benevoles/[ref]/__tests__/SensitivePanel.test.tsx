import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { SensitiveErasure } from "@/server/services/erasureView";
import { SensitivePanel } from "../SensitivePanel";

const { revealSensitiveAction } = vi.hoisted(() => ({ revealSensitiveAction: vi.fn() }));
vi.mock("../actions", () => ({ revealSensitiveAction }));

const day = new Date("2027-01-02T10:00:00.000Z");
const NONE: SensitiveErasure = {
  before: null,
  erased: { address: null, birth: null, contacts: null },
  birthWaits: false,
  waiting: null,
};
const empty = {
  personId: "p1",
  birthDate: null,
  birthCity: null,
  birthDepartment: null,
  birthCountry: null,
  street: null,
  addressComplement: null,
  postalCode: null,
  city: null,
  country: null,
  addressErasedAt: null,
  birthErasedAt: null,
  contactsErasedAt: null,
  parentalAuthorization: null,
  parentalAuthorizationDate: null,
  emergencyContacts: [],
};
const show = (erasure: SensitiveErasure | null) =>
  render(<SensitivePanel personId="p1" erasure={erasure} arrivalHref="/arrivee" />);
const note = () => screen.queryByTestId("erasure-note");
async function reveal(data: object) {
  revealSensitiveAction.mockResolvedValue({ ok: true, data: { ...empty, ...data } });
  await userEvent.click(screen.getByRole("button", { name: "Afficher les données sensibles" }));
}
const row = (label: string) => screen.getByText(label).nextElementSibling;

beforeEach(() => vi.clearAllMocks());

it("OFF: nothing more than before, folded and open", async () => {
  const { container } = show(null);
  expect(note()).toBeNull();
  await reveal({});
  expect(container).not.toHaveTextContent(/effac/i);
  for (const label of ["Date de naissance", "Lieu de naissance", "Adresse"])
    expect(row(label)).toHaveTextContent(/^Non renseigné$/);
});

it.each<[string, Partial<SensitiveErasure>, string]>([
  [
    "before",
    { before: { announced: "ADDRESS_AND_BIRTH", keepsBirth: false } },
    "L'adresse et la naissance servent à créer le compte Gaia. Elles seront effacées à l'ajout du NIVOL.",
  ],
  [
    "an adult, after",
    { erased: { address: day, birth: day, contacts: null } },
    "Adresse et naissance effacées le 2 janvier 2027.",
  ],
  [
    "a minor, after",
    { erased: { address: day, birth: null, contacts: null }, birthWaits: true },
    "Adresse effacée le 2 janvier 2027. Naissance et personnes à prévenir gardées jusqu'à ses 18 ans, puis effacées automatiquement.",
  ],
])("%s", (_state, erasure, text) => {
  show({ ...NONE, ...erasure });
  expect(note()).toHaveTextContent(new RegExp(`^${text}$`));
});

it("waiting: why, and the way to « Arrivée »", () => {
  const waiting = { address: true, birth: true, contacts: false, unreadableDraft: false } as const;
  show({ ...NONE, waiting: { ...waiting, reason: "ATTESTATION" } });
  expect(note()).toHaveTextContent(
    "L'effacement de l'adresse et de la naissance attend l'attestation.",
  );
  expect(screen.getByRole("link", { name: "Voir l'arrivée" })).toHaveAttribute("href", "/arrivee");
});

it("ready: nothing to do, no link", () => {
  const waiting = { address: true, birth: false, contacts: false, unreadableDraft: false } as const;
  show({ ...NONE, waiting: { ...waiting, reason: "READY" } });
  expect(note()).toHaveTextContent("prochain passage quotidien");
  expect(screen.queryByRole("link")).toBeNull();
});

it("open: erased is said with its date, different from never given", async () => {
  show({ ...NONE, erased: { address: day, birth: day, contacts: day } });
  await reveal({ addressErasedAt: day, birthErasedAt: day, contactsErasedAt: day });
  expect(row("Date de naissance")).toHaveTextContent("Effacée le 2 janvier 2027");
  expect(row("Lieu de naissance")).toHaveTextContent("Effacé le 2 janvier 2027");
  expect(row("Adresse")).toHaveTextContent("Effacée le 2 janvier 2027");
  expect(row("Personnes à prévenir")).toHaveTextContent("Effacées le 2 janvier 2027");
  expect(screen.queryByText("B3")).toBeNull();
});

it("a value that is there wins over an old date of erasure", async () => {
  show({ ...NONE, erased: { address: day, birth: null, contacts: null } });
  await reveal({ addressErasedAt: day, street: "12 allée des Essais", birthDate: "2010-05-02" });
  expect(row("Adresse")).toHaveTextContent("12 allée des Essais");
  expect(row("Date de naissance")).toHaveTextContent("02/05/2010");
  expect(row("Lieu de naissance")).toHaveTextContent("Non renseigné");
});
