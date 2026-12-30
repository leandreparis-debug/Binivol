import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidateTraining } from "../ValidateTraining";

const { validateTrainingAction, moveRegistrationAction, refresh } = vi.hoisted(() => ({
  validateTrainingAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../actions", () => ({ validateTrainingAction, moveRegistrationAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), unstable_rethrow: vi.fn() }));

type Props = Partial<React.ComponentProps<typeof ValidateTraining>>;
const open = async (props: Props = {}) => {
  render(
    <ValidateTraining
      recordId="r1"
      code="PSE"
      name="Anne Exemple"
      start="2026-12-12"
      day="2026-12-12"
      comesBack
      today="2026-12-29"
      {...props}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Valider PSE, Anne Exemple" }));
};
const choose = (name: string) => userEvent.click(screen.getByRole("radio", { name }));
const saveButton = () => screen.getByRole("button", { name: "Enregistrer" });
/** The button is locked until the answer to the previous try. */
const save = async () => {
  await waitFor(() => {
    expect(saveButton()).toBeEnabled();
  });
  await userEvent.click(saveButton());
};

beforeEach(() => {
  vi.clearAllMocks();
  validateTrainingAction.mockResolvedValue({ ok: true, data: null });
  moveRegistrationAction.mockResolvedValue({ ok: true, data: null });
});

it("proposes no result: nothing is sent before a choice", async () => {
  await open();
  expect(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([
    false,
    false,
    false,
    false,
  ]);
  await save();
  expect(validateTrainingAction).not.toHaveBeenCalled();
  expect(await screen.findByText("Choisis un résultat.")).toHaveAttribute("role", "alert");
  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Obtenue" })).toHaveFocus();
  });
});

it("« Obtenue » sends the last day of the training, then closes", async () => {
  await open();
  expect(screen.queryByLabelText(/Date d'obtention/)).toBeNull();
  await choose("Obtenue");
  expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-12");
  expect(screen.getByLabelText(/Date d'obtention/)).toHaveAttribute("max", "2026-12-29");
  await save();
  expect(validateTrainingAction).toHaveBeenCalledWith({
    id: "r1",
    outcome: "PASSED",
    date: "2026-12-12",
    seenDate: "2026-12-12",
  });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(refresh).toHaveBeenCalled();
});

it("proposes today at most when the training is not over", async () => {
  await open({ start: "2026-12-28", day: "2026-12-30" });
  expect(screen.getByText("Cette date n'est pas encore passée.")).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Absence" })).toBeEnabled();
  await choose("Obtenue");
  expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-29");
});

it("asks for the date when it is not known", async () => {
  await open({ start: null, day: null });
  await choose("Obtenue");
  expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("");
  await save();
  expect(validateTrainingAction).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveFocus();
  });
  expect(screen.getByText("Indique la date d'obtention.")).toHaveAttribute("role", "alert");
});

it.each([
  ["Pas obtenue", "FAILED"],
  ["Absence", "ABSENT"],
])("« %s » sends no date and says where the person goes", async (label, outcome) => {
  await open();
  await choose(label);
  expect(screen.getByText("La personne revient dans À inscrire.")).toBeInTheDocument();
  expect(screen.queryByLabelText(/Date d'obtention/)).toBeNull();
  await save();
  expect(validateTrainingAction).toHaveBeenCalledWith({
    id: "r1",
    outcome,
    seenDate: "2026-12-12",
  });
});

it("says so when the person does not go back", async () => {
  await open({ comesBack: false });
  await choose("Absence");
  expect(screen.getByText("La personne ne revient pas dans À inscrire.")).toBeInTheDocument();
});

it("offers neither failure nor absence before the first day", async () => {
  await open({ start: "2027-01-12", day: "2027-01-13" });
  expect(
    screen.getByText(
      "Cette formation n'a pas encore eu lieu. Si le jour est faux, choisis « Changer la date ».",
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Pas obtenue" })).toBeDisabled();
  expect(screen.getByRole("radio", { name: "Absence" })).toBeDisabled();
  expect(screen.getByRole("radio", { name: "Changer la date" })).toBeEnabled();
});

it("after a change by somebody else, reloads, keeps the choice and sends the new day", async () => {
  validateTrainingAction.mockResolvedValueOnce({
    ok: false,
    error: "La date de cette personne a changé. Recharge la page.",
  });
  function List() {
    const [day, setDay] = useState("2026-12-12");
    refresh.mockImplementation(() => {
      setDay("2026-12-19");
    });
    return (
      <ValidateTraining
        recordId="r1"
        code="PSE"
        name="Anne"
        start={day}
        day={day}
        comesBack
        today="2026-12-29"
      />
    );
  }
  render(<List />);
  await userEvent.click(screen.getByRole("button", { name: /^Valider/ }));
  await choose("Obtenue");
  await save();
  expect(await screen.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
  await waitFor(() => {
    expect(saveButton()).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
  expect(await screen.findByText(/La page est à jour. Vérifie/)).toHaveFocus();
  expect(screen.getByRole("radio", { name: "Obtenue" })).toBeChecked();
  expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-19");
  await save();
  expect(validateTrainingAction).toHaveBeenLastCalledWith({
    id: "r1",
    outcome: "PASSED",
    date: "2026-12-19",
    seenDate: "2026-12-19",
  });
});

it("sends the day seen at the opening, whatever the page shows since", async () => {
  const at = (start: string) => (
    <ValidateTraining
      recordId="r1"
      code="PSE"
      name="Anne"
      start={start}
      day={start}
      comesBack
      today="2026-12-29"
    />
  );
  const view = render(at("2026-12-12"));
  await userEvent.click(screen.getByRole("button", { name: /^Valider/ }));
  await choose("Absence");
  view.rerender(at("2026-12-19"));
  await save();
  expect(validateTrainingAction).toHaveBeenCalledWith({
    id: "r1",
    outcome: "ABSENT",
    seenDate: "2026-12-12",
  });
});

it("clears the error of a date once it is corrected", async () => {
  await open({ start: null, day: null });
  await choose("Obtenue");
  await save();
  const field = screen.getByLabelText(/Date d'obtention/);
  await waitFor(() => {
    expect(field).toBeInvalid();
  });
  await userEvent.type(field, "2026-12-01");
  expect(field).toBeValid();
});

it("« Changer la date » asks for the new day and moves the registration", async () => {
  await open();
  await choose("Changer la date");
  await save();
  expect(moveRegistrationAction).not.toHaveBeenCalled();
  expect(await screen.findByText("Indique la nouvelle date.")).toHaveAttribute("role", "alert");
  await userEvent.type(screen.getByLabelText(/Nouvelle date/), "2027-02-01");
  await save();
  expect(moveRegistrationAction).toHaveBeenCalledWith({
    id: "r1",
    day: "2027-02-01",
    seenDate: "2026-12-12",
  });
  expect(validateTrainingAction).not.toHaveBeenCalled();
});

it.each([
  ["a refusal", () => Promise.resolve({ ok: false, error: "Ce résultat est déjà saisi." }), /déjà/],
  ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch")), /Connexion perdue/],
])("keeps the choice after %s and goes to the message", async (_, answer, text) => {
  validateTrainingAction.mockImplementation(answer);
  await open();
  await choose("Absence");
  await save();
  expect(await screen.findByRole("alert")).toHaveTextContent(text);
  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveFocus();
  });
  expect(screen.getByRole("radio", { name: "Absence" })).toBeChecked();
});

it("is used with the keyboard", async () => {
  await open();
  await userEvent.click(screen.getByRole("radio", { name: "Obtenue" }));
  await userEvent.keyboard("{ArrowDown}");
  expect(screen.getByRole("radio", { name: "Pas obtenue" })).toBeChecked();
});

it.each([
  ["Pas obtenue", "FAILED"],
  ["Absence", "ABSENT"],
])("« %s » on a line without a date asks for the day of the training", async (label, outcome) => {
  await open({ start: null, day: null });
  await choose(label);
  await save();
  expect(validateTrainingAction).not.toHaveBeenCalled();
  const field = screen.getByLabelText(/Date de la formation/);
  await waitFor(() => {
    expect(field).toHaveFocus();
  });
  expect(screen.getByText("Indique la date de la formation.")).toHaveAttribute("role", "alert");
  await userEvent.type(field, "2027-01-01");
  await save();
  expect(
    await screen.findByText("La date de la formation ne peut pas être dans le futur."),
  ).toBeInTheDocument();
  await userEvent.clear(field);
  await userEvent.type(field, "2024-03-02");
  expect(screen.getByText(/12 mois ou plus/)).toBeInTheDocument();
  await userEvent.clear(field);
  await userEvent.type(field, "2026-12-01");
  expect(screen.getByText("La personne revient dans À inscrire.")).toBeInTheDocument();
  await save();
  expect(validateTrainingAction).toHaveBeenCalledWith({
    id: "r1",
    outcome,
    date: "2026-12-01",
    seenDate: null,
  });
});

it("shows next to the field why the new day is refused, and keeps the choice", async () => {
  const sentence = "Cette personne est déjà inscrite à cette date. Choisis un autre jour.";
  moveRegistrationAction.mockResolvedValue({ ok: false, error: sentence, code: "INVALID_DATA" });
  await open();
  await choose("Changer la date");
  await userEvent.type(screen.getByLabelText(/Nouvelle date/), "2026-12-12");
  await save();
  const field = screen.getByLabelText(/Nouvelle date/);
  await waitFor(() => {
    expect(field).toHaveAccessibleDescription(sentence);
  });
  await waitFor(() => {
    expect(field).toHaveFocus();
  });
  expect(field).toHaveValue("2026-12-12");
  expect(screen.getByRole("radio", { name: "Changer la date" })).toBeChecked();
});

it("keeps the focus in the list once saved", async () => {
  render(
    <section tabIndex={-1} aria-label="Résultats à saisir" data-focus-after="">
      <ValidateTraining
        recordId="r1"
        code="PSE"
        name="Anne"
        start="2026-12-12"
        day="2026-12-12"
        comesBack
        today="2026-12-29"
      />
    </section>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Valider PSE, Anne" }));
  await choose("Absence");
  await save();
  await waitFor(() => {
    expect(screen.getByRole("region")).toHaveFocus();
  });
});

describe("opened by a line of another list", () => {
  const show = () => {
    const [onOpenChange, onSaved, onReloaded] = [vi.fn(), vi.fn(), vi.fn()];
    render(
      <ValidateTraining
        recordId="r1"
        code="PSE"
        name="Anne Exemple"
        start="2026-12-12"
        day="2026-12-12"
        comesBack
        today="2026-12-29"
        control={{ open: true, onOpenChange, onCloseAutoFocus: vi.fn() }}
        onSaved={onSaved}
        onReloaded={onReloaded}
      />,
    );
    return { onOpenChange, onSaved, onReloaded };
  };

  it("has no button of its own, and tells the list what was saved", async () => {
    const { onOpenChange, onSaved } = show();
    expect(screen.queryByRole("button", { name: /^Valider/ })).toBeNull();
    await choose("Obtenue");
    await save();
    expect(onSaved).toHaveBeenCalledExactlyOnceWith("Résultat enregistré pour Anne Exemple.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says that a date was changed, not a result", async () => {
    const { onSaved } = show();
    await choose("Changer la date");
    await userEvent.type(screen.getByLabelText(/Nouvelle date/), "2027-02-01");
    await save();
    expect(onSaved).toHaveBeenCalledWith("Nouvelle date enregistrée pour Anne Exemple.");
  });

  it("after « Recharger », lets the list decide", async () => {
    validateTrainingAction.mockResolvedValue({
      ok: false,
      error: "Ce résultat est déjà saisi. Recharge la page.",
    });
    const { onSaved, onReloaded } = show();
    await choose("Obtenue");
    await save();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    await waitFor(() => {
      expect(onReloaded).toHaveBeenCalledOnce();
    });
    expect(onSaved).not.toHaveBeenCalled();
  });
});
