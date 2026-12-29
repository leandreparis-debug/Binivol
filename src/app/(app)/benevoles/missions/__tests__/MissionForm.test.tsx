import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Navigation from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MissionCandidate, MissionRow } from "@/server/services/missions";
import { MissionForm } from "../MissionForm";

const { createMissionAction, updateMissionAction, replace } = vi.hoisted(() => ({
  createMissionAction: vi.fn(),
  updateMissionAction: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("../actions", () => ({ createMissionAction, updateMissionAction }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof Navigation>()),
  useRouter: () => ({ refresh: vi.fn(), replace }),
}));

const TODAY = "2026-12-29";
const people: MissionCandidate[] = [
  { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Adam", status: "ACTIVE", leftAt: null },
];
const mission: MissionRow = {
  id: "m1",
  type: "RESEAU",
  name: "Réseau du samedi",
  date: new Date("2027-01-02T00:00:00.000Z"),
  startTime: "08:30",
  durationMinutes: 90,
  place: "Parc",
  status: "UPCOMING",
  registered: 0,
  present: 0,
  absent: 0,
  cancelReason: null,
};

const text = (name: string) => screen.getByRole("textbox", { name });
const dateField = () => screen.getByLabelText(/^Date/);
const setDate = (value: string) => fireEvent.change(dateField(), { target: { value } });
const save = () => screen.getByRole("button", { name: "Enregistrer la mission" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a new mission", () => {
  it("after a refusal, the focus goes to the first wrong field", async () => {
    createMissionAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { durationMinutes: ["Durée invalide."], name: ["Le nom est obligatoire."] },
    });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.click(save());
    await waitFor(() => {
      expect(text("Nom")).toHaveFocus();
    });
  });

  it("after a refusal without a wrong field, the focus goes to the message", async () => {
    createMissionAction.mockResolvedValue({ ok: false, error: "Ta session a expiré." });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.click(save());
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
  });

  it("a lost network keeps what was typed, and sends to the list before a second try", async () => {
    createMissionAction.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.type(text("Nom"), "Crue");
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Connexion perdue. Regarde la liste des missions avant de recommencer.",
    );
    expect(text("Nom")).toHaveValue("Crue");
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends what was typed and chosen, then opens the mission", async () => {
    createMissionAction.mockResolvedValue({ ok: true, data: { id: "m9" } });
    render(<MissionForm people={people} today={TODAY} />);
    expect(screen.getByRole("button", { name: "Poste" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Urgence" }));
    expect(screen.getByRole("button", { name: "Poste" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.type(text("Nom"), "Crue");
    setDate("2026-12-28");
    fireEvent.change(screen.getByLabelText("Heure de début (facultatif)"), {
      target: { value: "09:00" },
    });
    await userEvent.type(text("Durée"), "1h30");
    await userEvent.type(text("Lieu (facultatif)"), "Mairie");
    await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
    await userEvent.click(save());
    expect(createMissionAction).toHaveBeenCalledWith({
      type: "URGENCE",
      name: "Crue",
      date: "2026-12-28",
      startTime: "09:00",
      durationMinutes: "1h30",
      place: "Mairie",
      personIds: ["p1"],
    });
    expect(replace).toHaveBeenCalledWith("/benevoles/missions/m9");
  });

  it("starts with the people given", async () => {
    createMissionAction.mockResolvedValue({ ok: true, data: { id: "m9" } });
    render(<MissionForm people={people} initialPersonIds={["p1"]} today={TODAY} />);
    expect(screen.getByRole("checkbox", { name: "Anne Adam" })).toBeChecked();
    await userEvent.click(save());
    expect(createMissionAction).toHaveBeenCalledWith(
      expect.objectContaining({ personIds: ["p1"] }),
    );
  });

  it("can be saved with nobody chosen", async () => {
    createMissionAction.mockResolvedValue({ ok: true, data: { id: "m9" } });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.click(save());
    expect(createMissionAction).toHaveBeenCalledWith(
      expect.objectContaining({ type: "POSTE", date: TODAY, personIds: [] }),
    );
  });

  it("asks « Quelle mission ? » for another type, and never wants a person's name", async () => {
    render(<MissionForm people={people} today={TODAY} />);
    const hint = "Ne mets pas de nom de personne ici.";
    expect(text("Nom")).toHaveAccessibleDescription(hint);
    expect(text("Lieu (facultatif)")).toHaveAccessibleDescription(hint);
    await userEvent.click(screen.getByRole("button", { name: "Autre" }));
    expect(text("Quelle mission ?")).toHaveAccessibleDescription(hint);
  });

  it("changes the question with the date", () => {
    render(<MissionForm people={people} today={TODAY} />);
    const question = () => screen.getByRole("heading", { level: 2 }).textContent;
    expect(question()).toBe("Qui est inscrit ?");
    setDate("2026-12-28");
    expect(question()).toBe("Qui était là ?");
    setDate("2026-12-30");
    expect(question()).toBe("Qui est inscrit ?");
  });

  it("says how the duration is understood as soon as it is valid", async () => {
    render(<MissionForm people={people} today={TODAY} />);
    const duration = text("Durée");
    expect(duration).toHaveAccessibleDescription("Exemple : 8 h");
    await userEvent.type(duration, "90");
    expect(duration).toHaveAccessibleDescription("Soit 90 h");
    await userEvent.type(duration, " min");
    expect(duration).toHaveAccessibleDescription("Soit 1 h 30");
    await userEvent.clear(duration);
    await userEvent.type(duration, "abc");
    expect(duration).toHaveAccessibleDescription("Exemple : 8 h");
  });

  it("links each error to its field and keeps what was typed", async () => {
    createMissionAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: {
        name: ["Erreur du nom."],
        date: ["Erreur de la date."],
        startTime: ["Erreur de l'heure."],
        durationMinutes: ["Erreur de la durée."],
        place: ["Erreur du lieu."],
        personIds: ["Erreur des personnes."],
      },
    });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.type(text("Nom"), "Forum");
    await userEvent.type(text("Durée"), "abc");
    await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
    await userEvent.click(save());
    // The errors show a little before the button is free again.
    await waitFor(() => {
      expect(save()).toBeEnabled();
    });

    for (const [field, message] of [
      [text("Nom"), "Erreur du nom."],
      [dateField(), "Erreur de la date."],
      [screen.getByLabelText("Heure de début (facultatif)"), "Erreur de l'heure."],
      [text("Durée"), "Erreur de la durée."],
      [text("Lieu (facultatif)"), "Erreur du lieu."],
    ] as const) {
      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(expect.stringContaining(message));
    }
    expect(screen.getByRole("group", { name: "Qui est inscrit ?" })).toHaveAccessibleDescription(
      "Erreur des personnes.",
    );
    expect(screen.getByText("Certaines valeurs sont invalides.")).toBeInTheDocument();
    expect(text("Nom")).toHaveValue("Forum");
    expect(text("Durée")).toHaveValue("abc");
    expect(screen.getByRole("checkbox", { name: "Anne Adam" })).toBeChecked();
    expect(replace).not.toHaveBeenCalled();
  });

  it("is sent once on a double click, even while the mission is opening", async () => {
    let answer: (value: unknown) => void = () => undefined;
    createMissionAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.dblClick(save());
    expect(createMissionAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer({ ok: true, data: { id: "m9" } });
      await Promise.resolve();
    });
    expect(replace).toHaveBeenCalledTimes(1);
    await userEvent.click(save());
    expect(createMissionAction).toHaveBeenCalledTimes(1);
  });
});

describe("an existing mission", () => {
  it("starts with its values, without the list of people, and saves the changes", async () => {
    updateMissionAction.mockResolvedValue({ ok: true, data: null });
    render(<MissionForm mission={mission} today={TODAY} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(text("Durée")).toHaveValue("1 h 30");
    await userEvent.type(text("Nom"), " matin");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));
    expect(updateMissionAction).toHaveBeenCalledWith({
      missionId: "m1",
      type: "RESEAU",
      name: "Réseau du samedi matin",
      date: "2027-01-02",
      startTime: "08:30",
      durationMinutes: "1 h 30",
      place: "Parc",
    });
    expect(replace).toHaveBeenCalledWith("/benevoles/missions/m1");
  });

  it("shows a refusal of the service", async () => {
    const error = "Des présences sont déjà confirmées. Choisis une date passée ou aujourd'hui.";
    updateMissionAction.mockResolvedValue({ ok: false, error });
    render(<MissionForm mission={mission} today={TODAY} />);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
  });
});
