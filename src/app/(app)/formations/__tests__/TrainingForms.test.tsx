import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GroupEntryForm, ResultsForm } from "../TrainingForms";

const actions = vi.hoisted(() => ({
  setResultsAction: vi.fn(),
  recordGroupAction: vi.fn(),
  cancelRecordAction: vi.fn(),
  cancelSessionAction: vi.fn(),
  createSessionAction: vi.fn(),
  scheduleWishAction: vi.fn(),
}));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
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
  const show = () => render(<ResultsForm lines={lines} day="2026-12-12" today="2026-12-29" />);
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
      recordIds: ["r1"],
      result: "PASSED",
      date: "2026-12-12",
    });
    expect(screen.getByRole("status")).toHaveTextContent("1 résultat enregistré.");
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

describe("« Inscrire des personnes » on a date", () => {
  const show = (dayCame: boolean) =>
    render(
      <GroupEntryForm
        trainings={[]}
        fixedTraining={{ id: "t2", code: "PSE", label: "Premiers secours en équipe" }}
        sessionId="s1"
        date={{ last: "2026-12-12", today: "2026-12-29", dayCame }}
        people={[
          { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Exemple", status: "ACTIVE" },
          { id: "p2", ref: "P-00002", firstName: "Benoît", lastName: "Test", status: "PAUSED" },
        ]}
      />,
    );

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
    await userEvent.click(screen.getByRole("button", { name: "Inscrire 1 personne" }));
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "t2",
        sessionId: "s1",
        date: "",
        result: "REGISTERED",
        personIds: ["p1"],
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 personne inscrite.");
  });

  it("offers the other results once the day has come, « Inscrit » first", async () => {
    show(true);
    expect(screen.getByLabelText(/^Résultat/)).toHaveValue("REGISTERED");
    await userEvent.selectOptions(screen.getByLabelText(/^Résultat/), "PASSED");
    expect(screen.getByLabelText(/Date d'obtention/)).toHaveValue("2026-12-12");
  });
});
