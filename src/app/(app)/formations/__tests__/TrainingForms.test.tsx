import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CancelDialog, GroupEntryForm, ResultsForm } from "../TrainingForms";

const refresh = vi.hoisted(() => vi.fn());
const actions = vi.hoisted(() => ({
  setResultsAction: vi.fn(),
  recordGroupAction: vi.fn(),
  cancelRecordAction: vi.fn(),
}));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  unstable_rethrow: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  actions.setResultsAction.mockResolvedValue({ ok: true, data: { updated: 1 } });
});

describe("results in bulk", () => {
  const lines = [
    { id: "r1", name: "Anne Exemple", result: "REGISTERED" as const },
    { id: "r2", name: "Benoît Test", result: "ABSENT" as const },
  ];
  const show = () =>
    render(<ResultsForm lines={lines} start="2026-12-12" day="2026-12-12" today="2026-12-29" />);
  const button = () => screen.getByRole("button", { name: /^Enregistrer/ });

  it("tells a saved result from one to enter, and proposes none", () => {
    show();
    expect(screen.getByRole("checkbox", { name: /Anne Exemple/ })).toHaveAccessibleName(
      /Résultat à saisir/,
    );
    expect(screen.getByRole("checkbox", { name: /Benoît Test/ })).toHaveAccessibleName(
      /Enregistré : Absence/,
    );
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("");
  });

  it("sends the people ticked, with the obtention date", async () => {
    show();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-12");
    await userEvent.click(button());
    expect(actions.setResultsAction).toHaveBeenCalledWith({
      lines: [{ id: "r1", seenResult: "REGISTERED", seenDate: "2026-12-12" }],
      result: "PASSED",
      date: "2026-12-12",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("1 résultat enregistré.");
    expect(screen.getByRole("checkbox", { name: /Anne Exemple/ })).not.toBeChecked();
  });

  it("asks for a result, and refuses an obtention date to come", async () => {
    show();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.click(button());
    await waitFor(() => {
      expect(screen.getByLabelText(/^Résultat/)).toHaveFocus();
    });
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    await userEvent.clear(screen.getByLabelText(/Date d'obtention/));
    await userEvent.type(screen.getByLabelText(/Date d'obtention/), "2027-01-01");
    await userEvent.click(button());
    await waitFor(() => {
      expect(screen.getByLabelText(/Date d'obtention/)).toHaveFocus();
    });
    expect(actions.setResultsAction).not.toHaveBeenCalled();
  });

  it("Enter in the date never saves the list", async () => {
    show();
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne Exemple/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    await userEvent.type(screen.getByLabelText(/Date d'obtention/), "{Enter}");
    expect(actions.setResultsAction).not.toHaveBeenCalled();
  });

  it("warns before replacing a saved result, and keeps the choice after a refusal", async () => {
    actions.setResultsAction.mockResolvedValue({ ok: false, error: "Ligne introuvable." });
    show();
    await userEvent.click(screen.getByRole("checkbox", { name: /Benoît Test/ }));
    expect(screen.getByText("1 résultat déjà enregistré sera remplacé.")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "FAILED");
    await userEvent.click(button());
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
    expect(screen.getByRole("checkbox", { name: /Benoît Test/ })).toBeChecked();
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("FAILED");
  });
});

describe("results in bulk, on a page that is not up to date", () => {
  const anne = { id: "r1", name: "Anne Exemple", result: "REGISTERED" as const };
  const benoit = { id: "r2", name: "Benoît Test", result: "REGISTERED" as const };
  const form = (lines: React.ComponentProps<typeof ResultsForm>["lines"]) => (
    <ResultsForm lines={lines} start="2026-12-12" day="2026-12-12" today="2026-12-29" />
  );

  it("keeps the choices, reloads, then drops the line that changed and names it", async () => {
    actions.setResultsAction.mockResolvedValueOnce({
      ok: false,
      error: "Un résultat a changé : Benoît Test. Recharge la page.",
    });
    function View() {
      const [lines, setLines] = useState<React.ComponentProps<typeof ResultsForm>["lines"]>([
        anne,
        benoit,
      ]);
      refresh.mockImplementation(() => {
        setLines([anne, { ...benoit, result: "PASSED" }]);
      });
      return form(lines);
    }
    render(<View />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Benoît/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "ABSENT");
    await userEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Un résultat a changé");
    expect(screen.getByRole("checkbox", { name: /Benoît/ })).toBeChecked();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Enregistrer/ })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Changé entre-temps, donc plus coché : Benoît Test.",
    );
    expect(screen.getByRole("checkbox", { name: /Benoît/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Anne/ })).toBeChecked();
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("ABSENT");
    await userEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
    expect(actions.setResultsAction).toHaveBeenLastCalledWith({
      lines: [{ id: "r1", seenResult: "REGISTERED", seenDate: "2026-12-12" }],
      result: "ABSENT",
      date: "",
    });
  });

  it("a date moved by somebody else: same way out, with the new day", async () => {
    actions.setResultsAction.mockResolvedValueOnce({
      ok: false,
      error: "La date de Anne E. a changé. Recharge la page.",
    });
    function View() {
      const [day, setDay] = useState("2026-12-12");
      refresh.mockImplementation(() => {
        setDay("2026-12-19");
      });
      return <ResultsForm lines={[anne]} start={day} day={day} today="2026-12-29" />;
    }
    render(<View />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    await userEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("La date de Anne E. a changé.");
    expect(screen.getByRole("checkbox", { name: /Anne/ })).toBeChecked();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Enregistrer/ })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Changé entre-temps, donc plus coché : Anne Exemple.",
    );
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("PASSED");
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-19");
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne/ }));
    await userEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
    expect(actions.setResultsAction).toHaveBeenLastCalledWith({
      lines: [{ id: "r1", seenResult: "REGISTERED", seenDate: "2026-12-19" }],
      result: "PASSED",
      date: "2026-12-19",
    });
  });

  it("also says who is no longer on the list", async () => {
    const view = render(form([anne, benoit]));
    await userEvent.click(screen.getByRole("checkbox", { name: /Benoît/ }));
    view.rerender(form([anne]));
    expect(screen.getByRole("status")).toHaveTextContent("Benoît Test");
  });

  it("« À confirmer » is not an entered result", async () => {
    render(form([{ ...anne, result: "TO_CONFIRM" }]));
    const box = screen.getByRole("checkbox", { name: /Anne/ });
    expect(box).toHaveAccessibleName(/À confirmer/);
    expect(box).not.toHaveAccessibleName(/Enregistré/);
    await userEvent.click(box);
    expect(screen.queryByText(/sera remplacé/)).toBeNull();
  });

  it("offers neither failure nor absence before the first day", () => {
    render(
      <ResultsForm
        lines={[{ ...anne, result: "PASSED" }]}
        start="2027-01-12"
        day="2027-01-12"
        today="2026-12-29"
      />,
    );
    expect(screen.queryByRole("option", { name: "Absence" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Pas obtenue" })).toBeNull();
    expect(screen.getByRole("option", { name: "Inscrit" })).toBeInTheDocument();
  });

  it("ties the missing people to the first box", async () => {
    render(form([anne]));
    await userEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
    await waitFor(() => {
      expect(screen.getByRole("checkbox")).toHaveAccessibleDescription(
        "Coche au moins une personne.",
      );
    });
  });
});

it("« Annuler la ligne » keeps the reason when the connection is lost", async () => {
  actions.cancelRecordAction.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<CancelDialog id="r1" label="PSE d'Anne" seen={{ result: "REGISTERED", date: null }} />);
  await userEvent.click(screen.getByRole("button"));
  await userEvent.type(screen.getByLabelText(/Motif/), "Erreur de saisie");
  await userEvent.click(screen.getByRole("button", { name: "Annuler la ligne" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Connexion perdue/);
  expect(screen.getByLabelText(/Motif/)).toHaveValue("Erreur de saisie");
});

describe("« Inscrire des personnes » on a date", () => {
  const form = (date: React.ComponentProps<typeof GroupEntryForm>["date"]) => (
    <GroupEntryForm
      referenceId="t2"
      sessionId="s1"
      date={date}
      people={[
        { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Exemple", status: "ACTIVE" },
        { id: "p2", ref: "P-00002", firstName: "Benoît", lastName: "Test", status: "PAUSED" },
      ]}
    />
  );
  const show = (dayCame: boolean) =>
    render(form({ start: "2026-12-12", last: "2026-12-12", today: "2026-12-29", dayCame }));

  it("registers, without another result before the day", async () => {
    actions.recordGroupAction.mockResolvedValue({
      ok: true,
      data: { saved: true, recordIds: ["r1"], warnings: [], urgence: null },
    });
    show(false);
    expect(screen.queryByLabelText(/^Résultat/)).toBeNull();
    expect(screen.queryByLabelText(/^Date/)).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Benoît Test\s*En pause/ })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox"), "anne{Enter}");
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne/ }));
    await userEvent.type(screen.getByRole("searchbox"), "{Enter}");
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Inscrire 1 personne le 12/12/2026" }),
    );
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "t2",
        sessionId: "s1",
        seenDate: "2026-12-12",
        date: "",
        result: "REGISTERED",
        personIds: ["p1"],
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 personne inscrite le 12/12/2026.",
    );
  });

  it("offers the other results once the day has come, « Inscrit » first", async () => {
    show(true);
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("REGISTERED");
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-12");
  });

  it("a date moved by somebody else: « Recharger », the choices stay, the new day is named", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: false,
      error: "Cette date a changé. Recharge la page.",
    });
    function View() {
      const [day, setDay] = useState("2026-12-12");
      refresh.mockImplementation(() => {
        setDay("2026-12-19");
      });
      return form({ start: day, last: day, today: "2026-12-29", dayCame: true });
    }
    render(<View />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Anne/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    await userEvent.click(screen.getByRole("button", { name: "Vérifier et enregistrer" }));
    expect(await screen.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Vérifier et enregistrer" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "La date est maintenant le 19/12/2026. Vérifie avant d'enregistrer.",
    );
    expect(screen.getByRole("checkbox", { name: /Anne/ })).toBeChecked();
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("PASSED");
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-19");
    await userEvent.click(screen.getByRole("button", { name: "Vérifier et enregistrer" }));
    expect(actions.recordGroupAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ seenDate: "2026-12-19", date: "2026-12-19", result: "PASSED" }),
    );
  });
});

describe("somebody not ready for the PSE, on the page of a date", () => {
  const people = [
    {
      id: "p1",
      ref: "P-00001",
      firstName: "Anne",
      lastName: "Exemple",
      status: "ACTIVE",
      pseMissing: [{ kind: "GEAR" as const }, { kind: "POST" as const }],
    },
    { id: "p2", ref: "P-00002", firstName: "Benoît", lastName: "Test", status: "ACTIVE" },
  ];
  const day = { start: "2026-12-12", last: "2026-12-12", today: "2026-12-29", dayCame: true };
  const show = (pse: boolean) =>
    render(<GroupEntryForm referenceId="t1" sessionId="s1" people={people} date={day} pse={pse} />);
  const box = () => screen.getByRole("checkbox", { name: /Anne Exemple/ });

  it("her box is disabled with what is missing, a result can still be entered", async () => {
    show(true);
    expect(box()).toBeDisabled();
    expect(box()).toHaveAccessibleName(/Il manque : matériel, poste de secours\./);
    expect(screen.getByRole("checkbox", { name: /Benoît Test/ })).toBeEnabled();
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "ABSENT");
    expect(box()).toBeEnabled();
    await userEvent.click(box());
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "REGISTERED");
    expect(box()).not.toBeChecked();
  });

  it("another training does not look at it", () => {
    show(false);
    expect(box()).toBeEnabled();
    expect(box()).not.toHaveAccessibleName(/manque/);
  });
});
