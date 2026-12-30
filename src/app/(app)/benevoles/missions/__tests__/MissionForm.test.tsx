import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  endTime: "10:00",
  durationMinutes: 90,
  organizer: "AUTRE",
  organizerOther: "UL fictive",
  place: "Parc",
  status: "UPCOMING",
  registered: 0,
  present: 0,
  absent: 0,
  cancelReason: null,
};

/** What the page showed, sent back with a change. */
const seen = {
  type: "RESEAU",
  name: "Réseau du samedi",
  date: new Date("2027-01-02T00:00:00.000Z"),
  startTime: "08:30",
  endTime: "10:00",
  organizer: "AUTRE",
  organizerOther: "UL fictive",
  place: "Parc",
};

const text = (name: string) => screen.getByRole("textbox", { name });
const dateField = () => screen.getByLabelText(/^Date/);
const setDate = (value: string) => fireEvent.change(dateField(), { target: { value } });
const start = () => screen.getByLabelText(/^Début/);
const end = () => screen.getByLabelText(/^Fin/);
const setTime = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const choice = (name: string) => screen.getByRole("radio", { name });
const save = () => screen.getByRole("button", { name: "Enregistrer la mission" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a new mission", () => {
  it("after a refusal, the focus goes to the first wrong field", async () => {
    createMissionAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { endTime: ["Donne l'heure de fin."], name: ["Le nom est obligatoire."] },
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
    setTime(start(), "09:00");
    setTime(end(), "10:30");
    await userEvent.click(choice("DT78"));
    await userEvent.type(text("Lieu (facultatif)"), "Mairie");
    await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
    await userEvent.click(save());
    expect(createMissionAction).toHaveBeenCalledWith({
      type: "URGENCE",
      name: "Crue",
      date: "2026-12-28",
      startTime: "09:00",
      endTime: "10:30",
      organizer: "DT78",
      organizerOther: "",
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

  it("computes the commitment time at once, and says when it ends the next day", () => {
    render(<MissionForm people={people} today={TODAY} />);
    expect(screen.queryByLabelText(/Durée/)).toBeNull();
    expect(start()).toBeRequired();
    expect(end()).toBeRequired();
    setTime(start(), "09:00");
    expect(screen.queryByText(/\d d'engagement/)).toBeNull();
    setTime(end(), "15:30");
    expect(end()).toHaveAccessibleDescription("6 h 30 d'engagement");
    setTime(start(), "19:00");
    setTime(end(), "07:00");
    expect(end()).toHaveAccessibleDescription("12 h d'engagement, fin le lendemain");
    setTime(end(), "19:00");
    expect(end()).toHaveAccessibleDescription("La fin est à la même heure que le début.");
  });

  it("asks whose mission it is, without a default, and which other", async () => {
    render(<MissionForm people={people} today={TODAY} />);
    expect(screen.getByRole("radiogroup", { name: "Pour" })).toBeRequired();
    for (const name of ["UL Versailles", "DT78", "Autre"]) expect(choice(name)).not.toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Précise" })).toBeNull();
    await userEvent.click(choice("Autre"));
    expect(text("Précise")).toBeRequired();
    await userEvent.click(choice("DT78"));
    expect(screen.queryByRole("textbox", { name: "Précise" })).toBeNull();
  });

  it("without a choice for whom, the focus goes to it", async () => {
    createMissionAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { organizer: ["Choisis pour qui est la mission."] },
    });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.click(save());
    await waitFor(() => {
      expect(choice("UL Versailles")).toHaveFocus();
    });
    expect(screen.getByRole("radiogroup", { name: "Pour" })).toHaveAccessibleDescription(
      "Choisis pour qui est la mission.",
    );
  });

  it("links each error to its field and keeps what was typed", async () => {
    createMissionAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: {
        name: ["Erreur du nom."],
        date: ["Erreur de la date."],
        startTime: ["Erreur de l'heure."],
        endTime: ["Erreur de la fin."],
        organizerOther: ["Erreur du texte."],
        place: ["Erreur du lieu."],
        personIds: ["Erreur des personnes."],
      },
    });
    render(<MissionForm people={people} today={TODAY} />);
    await userEvent.type(text("Nom"), "Forum");
    setTime(end(), "12:00");
    await userEvent.click(choice("Autre"));
    await userEvent.type(text("Précise"), "UL fictive");
    await userEvent.click(screen.getByRole("checkbox", { name: "Anne Adam" }));
    await userEvent.click(save());
    // The errors show a little before the button is free again.
    await waitFor(() => {
      expect(save()).toBeEnabled();
    });

    for (const [field, message] of [
      [text("Nom"), "Erreur du nom."],
      [dateField(), "Erreur de la date."],
      [start(), "Erreur de l'heure."],
      [end(), "Erreur de la fin."],
      [text("Précise"), "Erreur du texte."],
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
    expect(end()).toHaveValue("12:00");
    expect(text("Précise")).toHaveValue("UL fictive");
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
    updateMissionAction.mockResolvedValue({ ok: true, data: { status: "saved" } });
    render(<MissionForm mission={mission} today={TODAY} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(end()).toHaveAccessibleDescription("1 h 30 d'engagement");
    expect(choice("Autre")).toBeChecked();
    await userEvent.type(text("Nom"), " matin");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));
    expect(updateMissionAction).toHaveBeenCalledWith({
      missionId: "m1",
      type: "RESEAU",
      name: "Réseau du samedi matin",
      date: "2027-01-02",
      startTime: "08:30",
      endTime: "10:00",
      organizer: "AUTRE",
      organizerOther: "UL fictive",
      place: "Parc",
      seen,
    });
    expect(replace).toHaveBeenCalledWith("/benevoles/missions/m1");
  });

  describe("noted before the hours were asked", () => {
    const old = (startTime: string | null): MissionRow => ({
      ...mission,
      startTime,
      endTime: null,
      durationMinutes: 1500,
      organizer: null,
      organizerOther: null,
    });
    const send = () =>
      userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));

    it.each([[null], ["08:00"]])("start %j: keeps its length when nothing is given", async (at) => {
      updateMissionAction.mockResolvedValue({ ok: true, data: { status: "saved" } });
      render(<MissionForm mission={old(at)} today={TODAY} />);
      expect(end()).toHaveAccessibleDescription(
        "Temps noté avant : 25 h. Donne le début et la fin pour le remplacer.",
      );
      expect(end()).not.toBeRequired();
      await send();
      expect(updateMissionAction).toHaveBeenCalledWith(
        expect.objectContaining({ startTime: "", endTime: "", organizer: null }),
      );
    });

    it("sends the hours once one is given", async () => {
      updateMissionAction.mockResolvedValue({ ok: true, data: { status: "saved" } });
      render(<MissionForm mission={old("08:00")} today={TODAY} />);
      setTime(end(), "12:00");
      expect(end()).toHaveAccessibleDescription("4 h d'engagement");
      await send();
      expect(updateMissionAction).toHaveBeenCalledWith(
        expect.objectContaining({ startTime: "08:00", endTime: "12:00" }),
      );
    });
  });

  describe("changed by somebody else meanwhile", () => {
    const send = () =>
      userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));
    const now = { ...seen, name: "Réseau du parc", endTime: "18:00", durationMinutes: 570 };
    const changed = (by: string | null) => ({
      ok: true,
      data: { status: "changed", mission: now, by },
    });

    it("says what changed, keeps what was typed, and takes the rest", async () => {
      updateMissionAction.mockResolvedValueOnce(changed("Camille Démo"));
      render(<MissionForm mission={mission} today={TODAY} />);
      await userEvent.type(text("Nom"), " matin");
      await send();
      const box = await screen.findByRole("alert");
      expect(box).toHaveTextContent("Camille Démo a changé cette mission pendant ce temps.");
      expect(
        within(box)
          .getAllByRole("listitem")
          .map((li) => li.textContent),
      ).toEqual(["Nom : Réseau du parc", "Heures : 08:30 à 18:00"]);
      await waitFor(() => {
        expect(box).toHaveFocus();
      });
      expect(replace).not.toHaveBeenCalled();
      expect(text("Nom")).toHaveValue("Réseau du samedi matin");
      expect(end()).toHaveValue("18:00");

      updateMissionAction.mockResolvedValueOnce({ ok: true, data: { status: "saved" } });
      await send();
      const { durationMinutes: _, ...fresh } = now;
      expect(updateMissionAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: "Réseau du samedi matin", endTime: "18:00", seen: fresh }),
      );
      expect(replace).toHaveBeenCalledWith("/benevoles/missions/m1");
    });

    it("keeps the hours typed, both of them, over the new ones", async () => {
      updateMissionAction.mockResolvedValueOnce(changed(null));
      render(<MissionForm mission={mission} today={TODAY} />);
      setTime(start(), "09:00");
      await send();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Cette mission a changé pendant ce temps.",
      );
      expect(start()).toHaveValue("09:00");
      expect(end()).toHaveValue("10:00");
      expect(text("Nom")).toHaveValue("Réseau du parc");
    });

    it("an old mission given its hours: they replace the length noted before", async () => {
      const old = { ...mission, startTime: null, endTime: null, durationMinutes: 300 };
      updateMissionAction.mockResolvedValueOnce(changed(null));
      render(<MissionForm mission={old} today={TODAY} />);
      await send();
      await screen.findByRole("alert");
      expect(start()).toHaveValue("08:30");
      expect(end()).toBeRequired();
    });
  });

  it("shows a refusal of the service", async () => {
    const error = "Des présences sont déjà confirmées. Choisis une date passée ou aujourd'hui.";
    updateMissionAction.mockResolvedValue({ ok: false, error });
    render(<MissionForm mission={mission} today={TODAY} />);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer les changements" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
  });
});
