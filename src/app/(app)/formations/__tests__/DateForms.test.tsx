import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AddDateDialog, CancelDateDialog, EditDateDialog, OpenDateButton } from "../DateForms";
import { RegisterBoard } from "../RegisterBoard";

const actions = vi.hoisted(() => ({
  addTrainingDateAction: vi.fn(),
  editTrainingDateAction: vi.fn(),
  cancelTrainingDateAction: vi.fn(),
  recordGroupAction: vi.fn(),
  removeWishAction: vi.fn(),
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
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("somebody not ready for the PSE cannot be ticked, for the PSE only", async () => {
    const [anne, benoit] = people;
    if (!anne || !benoit) throw new Error("people");
    render(
      <AddDateDialog
        trainings={trainings.map((t) => ({ ...t, pse: t.code === "PSE" }))}
        people={[{ ...anne, pseMissing: [{ kind: "GEAR" }] }, benoit]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ajouter une date" }));
    const box = () => screen.getByRole("checkbox", { name: /Anne Exemple/ });
    await userEvent.click(box());
    expect(box()).toBeChecked();
    await userEvent.selectOptions(screen.getByLabelText(/^Formation/), "t2");
    expect(box()).toBeDisabled();
    expect(box()).not.toBeChecked();
    expect(box()).toHaveAccessibleName(/Il manque : matériel\./);
    expect(screen.getByRole("button", { name: "Ajouter la date" })).toBeInTheDocument();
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
        seenDate: "2027-01-12",
        date: "",
        result: "REGISTERED",
        personIds: ["p1"],
      }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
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
      await screen.findByText(/Cette date existait déjà. Tu peux y inscrire des personnes./),
    ).toBeInTheDocument();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /Benoît Test/ })).toBeChecked();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Inscrire 1 personne" })).toBeEnabled();
    });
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
    expect(await screen.findByText(/La date est ajoutée./)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("warnings")).toHaveFocus();
    });
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer quand même" }));
    expect(actions.recordGroupAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ acceptedWarnings: "k1", personIds: ["p2"] }),
    );
    expect(actions.addTrainingDateAction).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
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
    expect(await screen.findByText(/La date est ajoutée./)).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Une fiche est archivée.");
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
    expect(screen.getByRole("checkbox", { name: /Anne Exemple/ })).toBeChecked();
  });

  it("a date moved right after: « Recharger » opens its fields again, the people stay", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: false,
      error: "Cette date a changé. Recharge la page.",
    });
    await open();
    await fill();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.click(screen.getByRole("button", { name: /^Ajouter la date/ }));
    expect(await screen.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Inscrire 1 personne" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByLabelText(/^Date/)).toHaveValue("2027-01-12");
    expect(screen.getByRole("checkbox", { name: /Anne Exemple/ })).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a wrong field is right again as soon as it is corrected", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Ajouter la date" }));
    await userEvent.selectOptions(screen.getByLabelText(/^Formation/), "t2");
    expect(screen.queryByText("Choisis une formation.")).toBeNull();
    expect(screen.getByText("Indique la date.")).toBeInTheDocument();
  });

  it("says that nobody is registered, once the date is there, and ties it to the search", async () => {
    actions.addTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { id: "s0", existed: true },
    });
    await open();
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "Ajouter la date" }));
    expect(await screen.findByRole("button", { name: "Inscrire" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Inscrire" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Inscrire" }));
    expect(await screen.findByText("Personne n'est inscrit.")).toBeInTheDocument();
    expect(screen.queryByText("Rien n'est enregistré.")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveAccessibleDescription(
      "Choisis au moins une personne.",
    );
  });

  it("says when the list of people is cut", async () => {
    render(<AddDateDialog trainings={trainings} people={people} limitReached />);
    await userEvent.click(screen.getByRole("button", { name: "Ajouter une date" }));
    expect(screen.getByText(/La liste est trop longue/)).toBeInTheDocument();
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
      seen: { startDate: "2027-01-12", endDate: null, place: "Versailles", pegassUrl: null },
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

it("a date changed by somebody else: keeps what is typed, takes the rest, says what changed", async () => {
  const old = {
    id: "s1",
    startDate: "2027-01-12",
    endDate: "",
    place: "Versailles",
    pegassUrl: "",
  };
  actions.editTrainingDateAction.mockResolvedValueOnce({
    ok: false,
    error: "Cette date a changé. Recharge la page.",
  });
  actions.editTrainingDateAction.mockResolvedValueOnce({ ok: true, data: null });
  function View() {
    const [date, setDate] = useState(old);
    refresh.mockImplementation(() => {
      setDate({ ...old, place: "Viroflay", endDate: "2027-01-13" });
    });
    return <EditDateDialog date={date} />;
  }
  render(<View />);
  await userEvent.click(screen.getByRole("button", { name: "Modifier la date" }));
  await userEvent.type(screen.getByLabelText("Lieu (facultatif)"), " centre");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cette date a changé.");
  expect(screen.getByLabelText("Lieu (facultatif)")).toHaveValue("Versailles centre");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Changé entre-temps : fin (13/01/2027), lieu (Viroflay).",
  );
  expect(screen.getByLabelText("Lieu (facultatif)")).toHaveValue("Versailles centre");
  expect(screen.getByLabelText("Fin (facultatif)")).toHaveValue("2027-01-13");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(actions.editTrainingDateAction).toHaveBeenLastCalledWith({
    ...old,
    place: "Versailles centre",
    endDate: "2027-01-13",
    seen: { startDate: "2027-01-12", endDate: "2027-01-13", place: "Viroflay", pegassUrl: null },
  });
});

it("a typed day that can no longer be saved is dropped on « Recharger », and said", async () => {
  const old = {
    id: "s1",
    startDate: "2027-01-12",
    endDate: "",
    place: "Versailles",
    pegassUrl: "",
  };
  actions.editTrainingDateAction.mockResolvedValueOnce({
    ok: false,
    error: "Cette date a changé. Recharge la page.",
  });
  actions.editTrainingDateAction.mockResolvedValueOnce({ ok: true, data: null });
  function View() {
    const [now, setNow] = useState({ date: old, locked: false });
    refresh.mockImplementation(() => {
      setNow({ date: { ...old, place: "Viroflay" }, locked: true });
    });
    return <EditDateDialog date={now.date} dayLocked={now.locked} />;
  }
  render(<View />);
  await userEvent.click(screen.getByRole("button", { name: "Modifier la date" }));
  await userEvent.clear(screen.getByLabelText(/^Date/));
  await userEvent.type(screen.getByLabelText(/^Date/), "2027-01-19");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(await screen.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Le jour ne peut plus changer : le 19/01/2027 n'est pas gardé.",
  );
  expect(screen.getByLabelText(/^Date/)).toHaveValue("2027-01-12");
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(actions.editTrainingDateAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ startDate: "2027-01-12", place: "Viroflay" }),
  );
});

describe("« Annuler cette date »", () => {
  const who = (...back: boolean[]) =>
    back.map((comesBack, i) => ({ name: `Personne ${i + 1}`, comesBack }));
  const show = async (people = who(true, true, true)) => {
    render(<CancelDateDialog sessionId="s1" label="PSE du 12/01/2027" people={people} />);
    await userEvent.click(screen.getByRole("button"));
  };

  it("says who goes back, asks for a reason, then cancels", async () => {
    actions.cancelTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { people: 3, pseToCheck: 0 },
    });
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
    [[], "Personne n'est inscrit à cette date."],
    [[true], "La personne inscrite revient dans À inscrire."],
    [[false], "La personne inscrite ne revient pas dans À inscrire : Personne 1."],
    [
      [true, false, true],
      "2 inscrits sur 3 reviennent dans À inscrire. Pas dans la liste ensuite : Personne 2.",
    ],
    [
      [false, false],
      "Aucun des 2 inscrits ne revient dans À inscrire. Pas dans la liste ensuite : Personne 1, Personne 2.",
    ],
  ])("with %j: %s", async (back, text) => {
    await show(who(...back));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    [1, "La date est annulée. 1 personne est inscrite au PSE : vérifie son parcours."],
    [2, "La date est annulée. 2 personnes sont inscrites au PSE : vérifie leur parcours."],
  ])("says that %i registered for the PSE must be checked", async (pseToCheck, text) => {
    actions.cancelTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { people: 3, pseToCheck },
    });
    render(
      <RegisterBoard>
        <CancelDateDialog sessionId="s1" label="TCAS du 12/01/2027" people={who(true)} />
      </RegisterBoard>,
    );
    await userEvent.click(screen.getByRole("button"));
    await userEvent.type(screen.getByLabelText(/Motif/), "Salle fermée");
    await userEvent.click(screen.getByRole("button", { name: "Annuler cette date" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(text);
    });
  });

  it("the focus stays on the date once it is cancelled", async () => {
    actions.cancelTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { people: 1, pseToCheck: 0 },
    });
    render(
      <div role="group" aria-label="PSE" tabIndex={-1} data-focus-after="">
        <CancelDateDialog sessionId="s1" label="PSE du 12/01/2027" people={who(true)} />
      </div>,
    );
    await userEvent.click(screen.getByRole("button"));
    await userEvent.type(screen.getByLabelText(/Motif/), "Salle fermée");
    await userEvent.click(screen.getByRole("button", { name: "Annuler cette date" }));
    await waitFor(() => {
      expect(screen.getByRole("group", { name: "PSE" })).toHaveFocus();
    });
  });

  it("puts back the people left on a date already cancelled, with its own reason", async () => {
    actions.cancelTrainingDateAction.mockResolvedValue({
      ok: true,
      data: { people: 3, pseToCheck: 0 },
    });
    render(
      <CancelDateDialog
        sessionId="s1"
        label="PSE du 12/01/2027"
        people={who(true, true, true)}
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
