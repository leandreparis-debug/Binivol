import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AddDateDialog, CancelDateDialog, EditDateDialog, OpenDateButton } from "../DateForms";

const actions = vi.hoisted(() => ({
  addTrainingDateAction: vi.fn(),
  editTrainingDateAction: vi.fn(),
  cancelTrainingDateAction: vi.fn(),
  recordGroupAction: vi.fn(),
}));
const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  unstable_rethrow: vi.fn(),
}));

const trainings = [
  { id: "t1", code: "PSC", label: "Premiers secours citoyen" },
  { id: "t2", code: "PSE", label: "Premiers secours en équipe" },
];
const people = [
  { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Exemple", status: "ACTIVE" },
  { id: "p2", ref: "P-00002", firstName: "Benoît", lastName: "Test", status: "PAUSED" },
];
const saved = { ok: true, data: { saved: true, recordIds: ["r1"], warnings: [], urgence: null } };

beforeEach(() => {
  vi.clearAllMocks();
  actions.addTrainingDateAction.mockResolvedValue({ ok: true, data: { id: "s1", existed: false } });
  actions.recordGroupAction.mockResolvedValue(saved);
});

describe("« Ajouter une date »", () => {
  const open = async () => {
    render(<AddDateDialog trainings={trainings} people={people} />);
    await userEvent.click(screen.getByRole("button", { name: "Ajouter une date" }));
  };
  const fill = async () => {
    await userEvent.selectOptions(screen.getByLabelText(/^Formation/), "t2");
    await userEvent.type(screen.getByLabelText(/^Date/), "2027-01-12");
    await userEvent.type(screen.getByLabelText("Lieu (facultatif)"), "Versailles");
  };

  it("adds a date alone", async () => {
    await open();
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "Ajouter la date" }));
    expect(actions.addTrainingDateAction).toHaveBeenCalledWith({
      referenceId: "t2",
      startDate: "2027-01-12",
      endDate: "",
      place: "Versailles",
      pegassUrl: "",
    });
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes to the first missing field and sends nothing", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Ajouter la date" }));
    expect(actions.addTrainingDateAction).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByLabelText(/^Formation/)).toHaveFocus();
    });
    expect(screen.getByText("Choisis une formation.")).toBeInTheDocument();
    expect(screen.getByText("Indique la date.")).toBeInTheDocument();
  });

  it("registers the people chosen on the new date", async () => {
    await open();
    await fill();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.click(
      screen.getByRole("button", { name: "Ajouter la date et inscrire 1 personne" }),
    );
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "t2",
        sessionId: "s1",
        date: "",
        result: "REGISTERED",
        personIds: ["p1"],
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens an existing day and keeps the people chosen", async () => {
    actions.addTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { id: "s0", existed: true },
    });
    await open();
    await fill();
    await userEvent.click(screen.getByRole("checkbox", { name: /Benoît Test/ }));
    await userEvent.click(screen.getByRole("button", { name: /^Ajouter la date/ }));
    expect(
      screen.getByText(/Cette date existait déjà. Tu peux y inscrire des personnes./),
    ).toBeInTheDocument();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /Benoît Test/ })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Inscrire 1 personne" }));
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s0", personIds: ["p2"] }),
    );
    expect(actions.addTrainingDateAction).toHaveBeenCalledTimes(1);
  });

  it("shows the warnings, then registers without adding the date again", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: true,
      data: {
        saved: false,
        warnings: [{ code: "NOT_ACTIVE", personId: "p2", message: "Benoît Test est en pause." }],
        warningsKey: "k1",
      },
    });
    await open();
    await fill();
    await userEvent.click(screen.getByRole("checkbox", { name: /Benoît Test/ }));
    await userEvent.click(screen.getByRole("button", { name: /^Ajouter la date/ }));
    expect(screen.getByText(/La date est ajoutée./)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("warnings")).toHaveFocus();
    });
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer quand même" }));
    expect(actions.recordGroupAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ acceptedWarnings: "k1", personIds: ["p2"] }),
    );
    expect(actions.addTrainingDateAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that the date is added when the registration is refused, and keeps the choice", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: false,
      error: "Une fiche est archivée.",
    });
    await open();
    await fill();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.click(screen.getByRole("button", { name: /^Ajouter la date/ }));
    expect(screen.getByText(/La date est ajoutée./)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Une fiche est archivée.");
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
    expect(screen.getByRole("checkbox", { name: /Anne Exemple/ })).toBeChecked();
  });

  it("Enter never adds the date nor registers anybody", async () => {
    await open();
    await fill();
    await userEvent.type(screen.getByLabelText("Lieu (facultatif)"), "{Enter}");
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.type(screen.getByRole("searchbox"), "anne{Enter}");
    expect(actions.addTrainingDateAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox", { name: /Benoît/ })).toBeNull();
  });
});

describe("« Modifier la date »", () => {
  const date = {
    id: "s1",
    startDate: "2027-01-12",
    endDate: "",
    place: "Versailles",
    pegassUrl: "",
  };
  it("sends every detail, with the new day", async () => {
    actions.editTrainingDateAction.mockResolvedValue({ ok: true, data: null });
    render(<EditDateDialog date={date} />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier la date" }));
    await userEvent.clear(screen.getByLabelText(/^Date/));
    await userEvent.type(screen.getByLabelText(/^Date/), "2027-01-19");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.editTrainingDateAction).toHaveBeenCalledWith({
      ...date,
      startDate: "2027-01-19",
    });
  });

  it("keeps the day once a result is entered, and says why", async () => {
    render(<EditDateDialog date={date} dayLocked />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier la date" }));
    expect(screen.getByLabelText(/^Date/)).toBeDisabled();
    expect(screen.getByText(/Un résultat est déjà saisi/)).toBeInTheDocument();
  });

  it("keeps what was typed after a refusal", async () => {
    actions.editTrainingDateAction.mockResolvedValue({
      ok: false,
      error: "Cette formation a déjà une date ce jour-là.",
    });
    render(<EditDateDialog date={date} />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier la date" }));
    await userEvent.type(screen.getByLabelText("Lieu (facultatif)"), " centre");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
    expect(screen.getByLabelText("Lieu (facultatif)")).toHaveValue("Versailles centre");
  });
});

describe("« Cette date est annulée »", () => {
  const show = async (props: Partial<React.ComponentProps<typeof CancelDateDialog>> = {}) => {
    render(<CancelDateDialog sessionId="s1" label="PSE du 12/01/2027" count={3} {...props} />);
    await userEvent.click(screen.getByRole("button"));
  };

  it("says who goes back, asks for a reason, then cancels", async () => {
    actions.cancelTrainingDateAction.mockResolvedValue({ ok: true, data: { people: 3 } });
    await show();
    expect(screen.getByText("Les 3 inscrits reviennent dans À inscrire.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Annuler cette date" }));
    expect(actions.cancelTrainingDateAction).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByLabelText(/Motif/)).toHaveFocus();
    });
    await userEvent.type(screen.getByLabelText(/Motif/), "Formateur absent");
    await userEvent.click(screen.getByRole("button", { name: "Annuler cette date" }));
    expect(actions.cancelTrainingDateAction).toHaveBeenCalledWith({
      id: "s1",
      reason: "Formateur absent",
    });
  });

  it.each([
    [0, "Personne n'est inscrit à cette date."],
    [1, "La personne inscrite revient dans À inscrire."],
  ])("with %i people: %s", async (count, text) => {
    await show({ count });
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("promises nothing for a date 12 months old or more", async () => {
    await show({ comesBack: false });
    expect(screen.queryByText(/reviennent dans À inscrire\.$/)).toHaveTextContent(
      /12 mois ou plus.*seulement les personnes qui ont une demande ou une formation expirée/,
    );
    expect(screen.queryByText("Les 3 inscrits reviennent dans À inscrire.")).toBeNull();
  });

  it("puts back the people left on a date already cancelled, with its own reason", async () => {
    actions.cancelTrainingDateAction.mockResolvedValue({ ok: true, data: { people: 3 } });
    render(
      <CancelDateDialog
        sessionId="s1"
        label="PSE du 12/01/2027"
        count={3}
        cancelled={{ reason: "Salle fermée" }}
      />,
    );
    const name = "Remettre les inscrits dans À inscrire";
    await userEvent.click(screen.getByRole("button", { name }));
    expect(screen.queryByLabelText(/Motif/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name }));
    expect(actions.cancelTrainingDateAction).toHaveBeenCalledWith({
      id: "s1",
      reason: "Salle fermée",
    });
  });
});

it("« Ouvrir cette date » records it, then goes to its page", async () => {
  render(
    <OpenDateButton
      referenceId="t2"
      day="2027-01-12"
      place="Versailles"
      label="PSE du 12/01/2027"
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Ouvrir cette date, PSE du 12/01/2027" }),
  );
  expect(actions.addTrainingDateAction).toHaveBeenCalledWith({
    referenceId: "t2",
    startDate: "2027-01-12",
    place: "Versailles",
  });
  expect(push).toHaveBeenCalledWith("/formations/sessions/s1");
});
