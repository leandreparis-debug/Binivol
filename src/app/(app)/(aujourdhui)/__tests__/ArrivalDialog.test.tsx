import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ArrivalDialog, type ArrivalDraft } from "../ArrivalDialog";
import { arrival, type ArrivalAction, TODAY } from "./lines";

const { plan, refresh } = vi.hoisted(() => ({ plan: vi.fn(), refresh: vi.fn() }));
vi.mock("../arrivalActions", () => ({ planCandidacyReminderAction: plan }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), unstable_rethrow: vi.fn() }));

const onSaved = vi.fn();
function Held({ over = {}, gone = false }: { over?: Partial<ArrivalAction>; gone?: boolean }) {
  const [draft, setDraft] = useState<ArrivalDraft>();
  const { action, reason } = arrival(over);
  if (action.type !== "arrival") return null;
  return (
    <ArrivalDialog
      arrival={action}
      reason={reason}
      gone={gone}
      today={TODAY}
      draft={draft}
      onDraft={setDraft}
      control={{ open: true, onOpenChange: vi.fn(), onCloseAutoFocus: vi.fn() }}
      onSaved={onSaved}
    />
  );
}
const step = () => screen.getByLabelText("Prochaine étape");
const day = () => screen.getByLabelText(/Prochaine relance/);
const save = () => userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

beforeEach(() => {
  vi.clearAllMocks();
  plan.mockResolvedValue({ ok: true, data: null });
});

it("reaches her, says why, and leads to her arrival", () => {
  render(<Held />);
  const dialog = screen.getByRole("dialog", { name: "Ascelin Roche" });
  expect(dialog).toHaveAccessibleDescription("Rappeler pour la rencontre");
  expect(screen.getByRole("button", { name: "Téléphone, Ascelin Roche" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ouvrir son arrivée" })).toHaveAttribute(
    "href",
    expect.stringContaining("/benevoles/P-00002"),
  );
});

it.each([
  [{ phone: null, email: null }, "Ni téléphone ni e-mail sur sa fiche."],
  [{ phone: null }, "Pas de téléphone sur sa fiche."],
  [{ email: null }, "Pas d'e-mail sur sa fiche."],
])("says in words what is missing to reach her: %j", (over, text) => {
  render(<Held over={over} />);
  expect(screen.getByText(text)).toBeInTheDocument();
});

it("takes dates from tomorrow, and says so under the field, the text kept", async () => {
  render(<Held />);
  expect(day()).toHaveAttribute("min", "2026-11-07");
  expect(day()).toHaveValue("2026-11-13");
  await userEvent.clear(step());
  await userEvent.type(step(), "Écrire jeudi");
  await userEvent.clear(day());
  await save();
  expect(day()).toHaveAccessibleDescription(/^Indique la date\./);
  await userEvent.type(day(), "2026-11-06");
  await save();
  expect(day()).toHaveAccessibleDescription(/^Choisis une date à partir de demain\./);
  await waitFor(() => {
    expect(day()).toHaveFocus();
  });
  expect(plan).not.toHaveBeenCalled();
  expect(step()).toHaveValue("Écrire jeudi");
});

it("a refusal of the server about the date is under its field too", async () => {
  plan.mockResolvedValue({ ok: false, error: "Choisis une date à partir de demain." });
  render(<Held />);
  await save();
  await waitFor(() => {
    expect(day()).toHaveAccessibleDescription(/^Choisis une date à partir de demain\./);
  });
});

it("without a date nor a step before: sends that it showed none", async () => {
  render(<Held over={{ followUpAt: null, nextAction: null }} />);
  await save();
  expect(plan).toHaveBeenCalledWith(
    expect.objectContaining({ nextAction: "", seenFollowUpAt: "", seenNextAction: null }),
  );
});

it("changed meanwhile: keeps the text, and sends what is saved now only after « Recharger »", async () => {
  plan.mockResolvedValue({
    ok: false,
    error: "La candidature a changé entre-temps : recharge la page.",
    code: "STALE_CANDIDACY",
  });
  const view = render(<Held />);
  await userEvent.clear(step());
  await userEvent.type(step(), "Écrire jeudi");
  await save();
  expect(await screen.findByRole("alert")).toHaveTextContent("a changé entre-temps");
  const now = { stage: "CONFIRMED", nextAction: "Envoyer le dossier" } as const;
  refresh.mockImplementation(() => {
    view.rerender(<Held over={now} />);
  });
  await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
  expect(await screen.findByText(/La page est à jour/)).toHaveTextContent(
    "Prochaine étape enregistrée : Envoyer le dossier.",
  );
  expect(step()).toHaveValue("Écrire jeudi");
  plan.mockResolvedValue({ ok: true, data: null });
  await save();
  expect(plan).toHaveBeenLastCalledWith(
    expect.objectContaining({
      nextAction: "Écrire jeudi",
      seenStage: "CONFIRMED",
      seenNextAction: "Envoyer le dossier",
    }),
  );
  expect(onSaved).toHaveBeenCalledOnce();
});

it("no longer in the list: nothing can be saved, the text stays", async () => {
  render(<Held gone />);
  expect(screen.getByRole("alert")).toHaveTextContent("n'est plus dans ta liste");
  expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await waitFor(() => {
    expect(step()).toHaveValue("Rappeler pour la rencontre");
  });
});
