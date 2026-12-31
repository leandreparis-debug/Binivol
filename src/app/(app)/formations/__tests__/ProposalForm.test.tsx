import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ProposalForm } from "../ProposalForm";

const actions = vi.hoisted(() => ({ noteProposalAction: vi.fn() }));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

const person = (
  id: string,
  name: string,
  email: string | null,
  proposedAt: string | null = null,
) => ({
  id,
  name,
  email,
  phone: email ? null : "06 00 00 00 00",
  state: "NEVER" as const,
  until: null,
  proposedAt,
});
const show = (
  known = [{ day: "2027-01-16", lastDay: "", startTime: "", endTime: "", place: "Local" }],
) =>
  render(
    <ProposalForm
      referenceId="r1"
      name="ECG"
      author="Alix Fictive"
      today="2026-12-31"
      people={[
        person("p1", "Alice Fictive", "alice@exemple.test"),
        person("p2", "Noa Fictive", "noa@exemple.test", "12/12/2026"),
        person("p3", "Sam Fictif", null),
      ]}
      known={known}
    />,
  );
const message = () => screen.getByLabelText<HTMLTextAreaElement>("Message");
const note = () => screen.getByRole("button", { name: /^C'est envoyé, noter sur/ });

beforeEach(() => {
  actions.noteProposalAction.mockReset();
  actions.noteProposalAction.mockResolvedValue({ ok: true, data: { noted: 1 } });
});

it("everybody with an e-mail is ticked, the others are to call", () => {
  show();
  expect(screen.getByRole("checkbox", { name: /^Alice Fictive/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /^Noa Fictive/ })).toBeChecked();
  expect(screen.getByText("Dates déjà proposées le 12/12/2026")).toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: /Sam/ })).toBeNull();
  expect(screen.getByText("Sam Fictif, 06 00 00 00 00")).toBeInTheDocument();
  expect(message().value).toContain("- samedi 16 janvier 2027, lieu : Local");
});

it("notes the people still ticked, once", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("checkbox", { name: /^Noa Fictive/ }));
  await user.click(note());
  expect(actions.noteProposalAction).toHaveBeenCalledExactlyOnceWith({
    referenceId: "r1",
    personIds: ["p1"],
    dates: [{ day: "2027-01-16", lastDay: null }],
  });
  expect(await screen.findByText("Noté dans le journal de 1 personne.")).toBeInTheDocument();
  expect(note()).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: /^Noa Fictive/ }));
  expect(note()).toBeEnabled();
});

it("without a day, nothing is noted and the field says it", async () => {
  const user = userEvent.setup();
  show([]);
  await user.click(note());
  expect(actions.noteProposalAction).not.toHaveBeenCalled();
  expect(screen.getByText("Choisis le jour.")).toBeInTheDocument();
  expect(screen.getByText("Vérifie les dates.")).toBeInTheDocument();
});

it("refuses an end before the start, and an answer after the training", async () => {
  const user = userEvent.setup();
  show([{ day: "2027-01-16", lastDay: "", startTime: "17:00", endTime: "09:00", place: "" }]);
  fireEvent.change(screen.getByLabelText("Réponse avant le"), { target: { value: "2027-01-20" } });
  await user.click(screen.getByRole("button", { name: "Copier le message" }));
  expect(screen.getByText("La fin est avant le début.")).toBeInTheDocument();
  expect(screen.getByText("Cette date est après la formation.")).toBeInTheDocument();
  expect(screen.getByText("Vérifie les dates.")).toBeInTheDocument();
  expect(screen.queryByText("Message copié.")).toBeNull();
});

it("keeps what was typed when the people change, and says it", async () => {
  const user = userEvent.setup();
  show();
  await user.type(message(), " PS : apporte ton stylo.");
  await user.click(screen.getByRole("checkbox", { name: /^Noa Fictive/ }));
  expect(message().value).toContain("PS : apporte ton stylo.");
  expect(screen.getByText(/ont changé depuis tes modifications/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reprendre le texte de Binivole" }));
  expect(message().value).toMatch(/^Bonjour,\n/);
});
