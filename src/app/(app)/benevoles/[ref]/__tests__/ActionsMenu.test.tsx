import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActionsMenu, type ActionsMenuProps } from "../ActionsMenu";
import { JournalCard } from "../JournalCard";

const m = vi.hoisted(() => ({
  push: vi.fn(),
  planFollowUpAction: vi.fn(),
  changeStatusAction: vi.fn(),
  startTrackAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: m.push }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../actions", () => ({
  changeStatusAction: m.changeStatusAction,
  correctNivolAction: vi.fn(),
  returnFormerAction: vi.fn(),
  updateIdentityAction: vi.fn(),
}));
vi.mock("../../../parcours/stagiaires/actions", () => ({ startTrackAction: m.startTrackAction }));
vi.mock("../appointmentActions", () => ({
  cancelAppointmentAction: vi.fn(),
  createAppointmentAction: vi.fn(),
  endAppointmentAction: vi.fn(),
}));
vi.mock("../journalActions", () => ({ addCommentAction: vi.fn(), archiveCommentAction: vi.fn() }));
vi.mock("../followUpActions", () => ({
  planFollowUpAction: m.planFollowUpAction,
  completeFollowUpAction: vi.fn(),
}));
vi.mock("../../../formations/actions", () => ({
  addWishAction: vi.fn(),
  cancelRecordAction: vi.fn(),
  recordForPersonAction: vi.fn(),
}));

const ALL = {
  addTraining: true,
  addWish: true,
  joinMission: true,
  followToPse: true,
  planFollowUp: true,
  writeJournal: true,
  update: true,
  changeStatus: true,
  returnFormer: false,
  seeB3: true,
  correctNivol: true,
  gdprExport: true,
};
const props = (patch: Partial<ActionsMenuProps> = {}): ActionsMenuProps => ({
  person: {
    id: "p1",
    ref: "P-00001",
    name: "Anne Exemple",
    status: "ACTIVE",
    nivol: "00001234567A",
    legacyImport: false,
    pauseUntil: null,
    identity: {
      civility: "MME",
      firstName: "Anne",
      lastName: "Exemple",
      birthName: null,
      usageName: null,
      email: null,
      phone: null,
      proEmail: null,
      proPhone: null,
      profession: null,
      sector: null,
      company: null,
      notes: null,
      greetingOptOut: false,
    },
  },
  today: "2026-12-29",
  trainings: [{ id: "r1", code: "PSC", label: "Premiers secours" }],
  functions: [{ id: "f1", code: "CI", label: "Chef d'intervention" }],
  openFollowUp: null,
  can: ALL,
  ...patch,
});

const trigger = () => screen.getByRole("button", { name: "Toutes les actions" });
async function menu() {
  await userEvent.click(trigger());
  return within(screen.getByRole("dialog", { name: "Anne Exemple" }));
}
/** The form opened by the menu, once it can be used. */
async function formNamed(name: string) {
  const dialog = await screen.findByRole("dialog", { name });
  await waitFor(() => {
    expect(dialog).toHaveStyle({ pointerEvents: "auto" });
  });
  return within(dialog);
}
type Menu = Awaited<ReturnType<typeof menu>>;
const rows = (list: Menu) => list.getAllByRole("listitem").map((row) => row.textContent.trim());

beforeEach(() => {
  vi.clearAllMocks();
});

it("one row per action, in order", async () => {
  render(<ActionsMenu {...props()} />);
  expect(rows(await menu())).toEqual([
    "Ajouter une formation",
    "Ajouter une demande de formation",
    "Ajouter une mission",
    "Suivre jusqu'au PSE",
    "Nommer à une fonction",
    "Planifier un suivi",
    "Créer une tâche",
    "Écrire dans le journal",
    "Modifier la fiche",
    "Changer le statut Pause, départ, retour",
    "Corriger le NIVOL",
    "B3 vu en 2026",
    "Exporter les données (RGPD)",
  ]);
});

it("what is not allowed is not shown", async () => {
  const none = Object.fromEntries(Object.keys(ALL).map((key) => [key, false])) as typeof ALL;
  render(<ActionsMenu {...props({ can: none, functions: [] })} />);
  expect(rows(await menu())).toEqual(["Créer une tâche"]);
});

it("« Retour d'un ancien » takes the place of the change of status", async () => {
  render(<ActionsMenu {...props({ can: { ...ALL, changeStatus: false, returnFormer: true } })} />);
  const list = await menu();
  expect(list.queryByRole("button", { name: /Changer le statut/ })).toBeNull();
  await userEvent.click(list.getByRole("button", { name: "Retour d'un ancien" }));
  expect(await screen.findByRole("dialog", { name: "Retour d'un ancien bénévole" })).toBeVisible();
});

describe("forms", () => {
  it.each([
    ["Ajouter une formation", "Ajouter une formation"],
    ["Ajouter une demande de formation", "Ajouter une demande de formation"],
    ["Suivre jusqu'au PSE", "Suivre jusqu'au PSE"],
    ["Nommer à une fonction", "Nommer à une fonction"],
    ["Planifier un suivi", "Planifier un suivi"],
    ["Modifier la fiche", "Modifier l'identité et les coordonnées"],
    ["Changer le statut Pause, départ, retour", "Changer le statut"],
    ["Corriger le NIVOL", "Corriger le NIVOL"],
  ])("%s: the menu closes, the form opens, the focus comes back", async (row, title) => {
    render(<ActionsMenu {...props()} />);
    await userEvent.click((await menu()).getByRole("button", { name: row }));
    const form = await screen.findByRole("dialog", { name: title });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await waitFor(() => {
      expect(form).toContainElement(document.activeElement as HTMLElement);
    });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(trigger()).toHaveFocus();
    });
  });

  it("closing the menu gives the focus back to its button", async () => {
    render(<ActionsMenu {...props()} />);
    await menu();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(trigger()).toHaveFocus();
    });
  });

  it("the departure no longer speaks of mentorships", async () => {
    m.changeStatusAction.mockResolvedValue({ ok: true, data: null });
    render(<ActionsMenu {...props()} />);
    await userEvent.click((await menu()).getByRole("button", { name: /Changer le statut/ }));
    await userEvent.selectOptions(await screen.findByLabelText(/Nouveau statut/), "LEFT");
    expect(screen.queryByText(/parrainage/i)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer le statut" }));
    expect(m.changeStatusAction).toHaveBeenCalledWith(
      expect.not.objectContaining({ endMentorships: expect.anything() as unknown }),
    );
  });
});

describe("« Suivre jusqu'au PSE »", () => {
  const openForm = async () => {
    render(<ActionsMenu {...props()} />);
    await userEvent.click((await menu()).getByRole("button", { name: "Suivre jusqu'au PSE" }));
    return formNamed("Suivre jusqu'au PSE");
  };

  it("nothing before the second click, then her track", async () => {
    m.startTrackAction.mockResolvedValue({ ok: true, data: null });
    const form = await openForm();
    expect(form.getByText(/^Anne Exemple rejoint les stagiaires\./)).toBeVisible();
    expect(m.startTrackAction).not.toHaveBeenCalled();
    await userEvent.click(form.getByRole("button", { name: "Suivre" }));
    expect(m.startTrackAction).toHaveBeenCalledWith({ personId: "p1" });
    await waitFor(() => {
      expect(m.push).toHaveBeenCalledWith("/parcours/stagiaires/P-00001");
    });
  });

  it("says why it is refused, and stays here", async () => {
    m.startTrackAction.mockResolvedValue({
      ok: false,
      error: "Cette personne a déjà un PSE valide.",
    });
    const form = await openForm();
    await userEvent.click(form.getByRole("button", { name: "Suivre" }));
    expect(await form.findByRole("alert")).toHaveTextContent("a déjà un PSE valide");
    expect(m.push).not.toHaveBeenCalled();
  });
});

describe("« Planifier un suivi »", () => {
  const openForm = async (openFollowUp: ActionsMenuProps["openFollowUp"]) => {
    render(<ActionsMenu {...props({ openFollowUp })} />);
    await userEvent.click((await menu()).getByRole("button", { name: "Planifier un suivi" }));
    return formNamed("Planifier un suivi");
  };

  it("creates a point when none is open", async () => {
    m.planFollowUpAction.mockResolvedValue({ ok: true, data: {} });
    const form = await openForm(null);
    expect(form.queryByText(/sera déplacé/)).toBeNull();
    await userEvent.type(form.getByLabelText(/Date/), "2027-01-12");
    await userEvent.click(form.getByRole("button", { name: "Planifier" }));
    expect(m.planFollowUpAction).toHaveBeenCalledWith({
      personId: "p1",
      date: "2027-01-12",
      seenDate: "",
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("says that the open point moves, and sends the day seen", async () => {
    m.planFollowUpAction.mockResolvedValue({
      ok: false,
      error: "Le point a changé. Recharge la page.",
    });
    const form = await openForm({ date: "2027-01-05" });
    expect(form.getByText("Le point prévu le 05/01/2027 sera déplacé.")).toBeVisible();
    await userEvent.type(form.getByLabelText(/Date/), "2027-02-01");
    await userEvent.click(form.getByRole("button", { name: "Planifier" }));
    expect(m.planFollowUpAction).toHaveBeenCalledWith({
      personId: "p1",
      date: "2027-02-01",
      seenDate: "2027-01-05",
    });
    expect(await form.findByRole("alert")).toHaveTextContent("Le point a changé.");
  });
});

describe("rows that lead elsewhere", () => {
  it("mission, task and export are links", async () => {
    render(<ActionsMenu {...props()} />);
    const list = await menu();
    expect(list.getByRole("link", { name: "Ajouter une mission" })).toHaveAttribute(
      "href",
      "/benevoles/missions/nouvelle?personne=P-00001",
    );
    expect(list.getByRole("link", { name: "Créer une tâche" })).toHaveAttribute(
      "href",
      "/?personne=P-00001",
    );
    const file = list.getByRole("link", { name: "Exporter les données (RGPD)" });
    expect(file).toHaveAttribute("href", "/api/rgpd/P-00001");
    expect(file).toHaveAttribute("download");
  });

  it("« B3 vu en 2026 » leads to its box, on « Aperçu »", async () => {
    render(<ActionsMenu {...props()} />);
    await userEvent.click((await menu()).getByRole("button", { name: "B3 vu en 2026" }));
    await waitFor(() => {
      expect(m.push).toHaveBeenCalledWith("/benevoles/P-00001?onglet=apercu#b3-vu");
    });
  });

  it("« Écrire dans le journal » opens Dossier on the field", async () => {
    render(<ActionsMenu {...props()} />);
    await userEvent.click((await menu()).getByRole("button", { name: "Écrire dans le journal" }));
    await waitFor(() => {
      expect(m.push).toHaveBeenCalledWith("/benevoles/P-00001?onglet=dossier#commentaire");
    });
  });

  it("« Écrire dans le journal », already on Dossier, goes to the field", async () => {
    render(
      <>
        <ActionsMenu {...props()} />
        <JournalCard personId="p1" note={null} entries={[]} total={0} />
      </>,
    );
    await userEvent.click((await menu()).getByRole("button", { name: "Écrire dans le journal" }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Ajouter un commentaire/)).toHaveFocus();
    });
    expect(m.push).not.toHaveBeenCalled();
  });
});
