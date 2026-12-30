import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { personHref } from "@/lib/personTabs";
import type { MissionRow } from "@/server/services/missions";
import type { TraineeBoard, TraineeRow } from "@/server/services/trainees";
import type { ModuleStep, TraineeSteps } from "@/server/trainees";
import Page from "../page";

const m = vi.hoisted(() => ({
  traineeBoard: vi.fn(),
  comingPosts: vi.fn(),
  trainingDates: vi.fn(),
  recordForPersonAction: vi.fn(),
  placeTraineeAction: vi.fn(),
  setGearAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<object>()),
  toParisDay: () => new Date("2026-11-04T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/trainees", () => ({
  traineeBoard: m.traineeBoard,
  PSE_CODES: ["PSE", "PSE1", "PSE2"],
}));
vi.mock("@/server/services/parcours", () => ({ comingPosts: m.comingPosts }));
vi.mock("@/server/services/trainingDates", () => ({ trainingDates: m.trainingDates }));
vi.mock("@/server/services/trainings", () => ({
  referenceOptions: () =>
    Promise.resolve([{ id: "ref_PSE", code: "PSE", label: "Premiers secours en équipe" }]),
}));
vi.mock("../../../formations/actions", () => ({ recordForPersonAction: m.recordForPersonAction }));
vi.mock("../actions", () => ({
  placeTraineeAction: m.placeTraineeAction,
  setGearAction: m.setGearAction,
}));

const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const PAST = at("2026-10-01");
const SOON = at("2026-11-20");
const moduleStep = (code: string, state: ModuleStep["state"]): ModuleStep => ({
  referenceId: `ref_${code}`,
  code,
  label: code,
  state,
  on: state === "PLANNED" ? SOON : state === "DONE" ? PAST : null,
  recordId: null,
  awaitsResult: false,
});
const ready: TraineeSteps = {
  modules: ["CRB", "GQS", "TCAU", "TCAS"].map((code) => moduleStep(code, "DONE")),
  gear: { state: "DONE", on: PAST },
  post: { state: "DONE", on: PAST, missionId: "m1", name: "Cross" },
  pse: { state: "MISSING", on: null, recordId: null, sessionId: null, awaitsResult: false },
  missing: [],
  ready: true,
  next: "PSE",
};
const row = (name: string, data: Partial<TraineeRow> = {}): TraineeRow => ({
  personId: `p_${name}`,
  ref: `P-${name}`,
  name: `${name} Fictif`,
  status: "ACTIVE",
  comments: 0,
  startedOn: PAST,
  gearPlannedOn: null,
  gearDoneOn: null,
  steps: ready,
  ...data,
});
const noPost = { state: "MISSING", on: null, missionId: null, name: null } as const;
const noGear = { state: "MISSING", on: null } as const;
const START = row("Noé", {
  steps: {
    ...ready,
    modules: [moduleStep("CRB", "DONE"), moduleStep("GQS", "MISSING")],
    gear: noGear,
    post: noPost,
    ready: false,
    next: "MODULE",
  },
});
const GEAR = row("Louise", {
  steps: { ...ready, gear: noGear, post: noPost, ready: false, next: "GEAR" },
});
const POST = row("Clémence", { steps: { ...ready, post: noPost, ready: false, next: "POST" } });
const READY = row("Inès");
const RESULT = row("Jade", {
  comments: 2,
  steps: {
    ...ready,
    next: "PSE_RESULT",
    pse: { state: "REGISTERED", on: PAST, recordId: "r1", sessionId: "s1", awaitsResult: true },
  },
});
const board = (rows: TraineeRow[], data: Partial<TraineeBoard> = {}): TraineeBoard => ({
  rows,
  total: rows.length,
  counts: { MODULES: 1, GEAR: 2, POST: 1, PSE: 2 },
  withdrawn: 0,
  ...data,
});
const open = async (query: Record<string, string> = {}) =>
  render(await Page({ searchParams: Promise.resolve(query) }));
const rowOf = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.traineeBoard.mockResolvedValue(board([START, GEAR, POST, READY, RESULT]));
  m.comingPosts.mockResolvedValue([]);
  m.trainingDates.mockResolvedValue({ upcoming: [] });
});

describe("the four cards", () => {
  it("say how many, what for, and open the list of that step", async () => {
    await open();
    const cards = within(screen.getByRole("navigation", { name: "Filtrer les stagiaires" }));
    expect(
      cards.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Tronc commun1à programmer", "/parcours/stagiaires?etape=tronc"],
      ["Matériel2à découvrir", "/parcours/stagiaires?etape=materiel"],
      ["Poste1à trouver", "/parcours/stagiaires?etape=poste"],
      ["PSE2prêts ou inscrits", "/parcours/stagiaires?etape=pse"],
    ]);
  });

  it.each([
    ["tronc", "MODULES", "Tronc commun à programmer"],
    ["materiel", "GEAR", "Matériel à découvrir"],
    ["poste", "POST", "Poste à trouver"],
    ["pse", "PSE", "PSE, prêts ou inscrits"],
  ])(
    "?etape=%s: as many rows as the card says, and the card lifts the filter",
    async (etape, filter, title) => {
      m.traineeBoard.mockResolvedValue(board([GEAR, START]));
      await open({ etape });
      expect(m.traineeBoard.mock.calls[0]?.[2]).toEqual({ filter, withdrawn: false });
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      const current = screen
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current.map((link) => link.getAttribute("href"))).toEqual(["/parcours/stagiaires"]);
    },
  );

  it("an unknown step shows everybody", async () => {
    await open({ etape: "autre" });
    expect(m.traineeBoard.mock.calls[0]?.[2]).toEqual({ withdrawn: false });
    expect(screen.getByRole("heading", { name: "Tous les stagiaires" })).toBeInTheDocument();
  });
});

describe("a row", () => {
  it("a table: her name, the two tracks and the PSE in words", async () => {
    await open();
    const table = within(screen.getByRole("table", { name: "Tous les stagiaires" }));
    expect(table.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Stagiaire",
      "Tronc commun",
      "Terrain",
      "PSE",
      "Journal",
      "Prochaine étape",
    ]);
    const start = rowOf("Noé");
    expect(start.getByRole("link", { name: "Noé Fictif" })).toHaveAttribute(
      "href",
      "/parcours/stagiaires/P-Noé",
    );
    for (const text of ["GQS à programmer", "Matériel à découvrir", "Après les deux parcours"])
      expect(start.getByText(text)).toBeInTheDocument();
    expect(rowOf("Jade").getByText("Résultat à saisir")).toBeInTheDocument();
  });

  it("one button, for the next step", async () => {
    await open();
    const action = (name: string) => {
      const [last] = rowOf(name).getAllByRole("cell").slice(-1);
      if (!last) throw new Error(name);
      const tools = within(last);
      return [...tools.queryAllByRole("button"), ...tools.queryAllByRole("link")].map(
        (el) => `${el.textContent} | ${el.getAttribute("aria-label") ?? ""}`,
      );
    };
    expect(action("Noé")).toEqual(["Inscrire | Inscrire en GQS, Noé Fictif"]);
    expect(action("Louise")).toEqual(["Fixer | Fixer la découverte du matériel, Louise Fictif"]);
    expect(action("Clémence")).toEqual(["Placer | Placer sur un poste, Clémence Fictif"]);
    expect(action("Inès")).toEqual(["Inscrire au PSE | Inscrire au PSE, Inès Fictif"]);
    expect(action("Jade")).toEqual(["Saisir | Saisir le résultat du PSE, Jade Fictif"]);
    expect(rowOf("Jade").getByRole("link", { name: /Saisir/ })).toHaveAttribute(
      "href",
      "/parcours/stagiaires/P-Jade#pse",
    );
  });

  it("comes back, arrival to finish: no PSE yet, and the way to « Arrivée »", async () => {
    const steps = { ...ready, missing: [{ kind: "ARRIVAL" as const }], ready: false };
    m.traineeBoard.mockResolvedValue(
      board([row("Alix", { steps: { ...steps, next: "ARRIVAL" } })]),
    );
    await open();
    const alix = rowOf("Alix");
    expect(alix.getByText("Après son arrivée")).toBeInTheDocument();
    expect(alix.queryByRole("button", { name: /PSE/ })).toBeNull();
    expect(alix.getByRole("link", { name: "Finir l'arrivée, Alix Fictif" })).toHaveAttribute(
      "href",
      personHref("P-Alix", "arrivee"),
    );
  });

  it("on a phone, the name of each column is read with its value", async () => {
    await open();
    for (const label of ["Tronc commun", "Terrain", "PSE"])
      expect(rowOf("Noé").getByText(label).closest("[aria-hidden]")).toBeNull();
  });

  it("the comments lead to her journal", async () => {
    await open();
    expect(
      rowOf("Jade").getByRole("link", { name: "2 commentaires, Jade Fictif" }),
    ).toHaveAttribute("href", "/parcours/stagiaires/P-Jade?onglet=journal");
    expect(rowOf("Noé").getByRole("link", { name: "Commenter, Noé Fictif" })).toBeInTheDocument();
  });

  it("registers for the missing module, on a known date", async () => {
    m.trainingDates.mockResolvedValue({
      upcoming: [
        { sessionId: "s_gqs", referenceId: "ref_GQS", startDate: SOON, place: null, people: [] },
      ],
    });
    m.recordForPersonAction.mockResolvedValue({
      ok: true,
      data: { saved: true, recordIds: ["r"] },
    });
    await open();
    await userEvent.click(rowOf("Noé").getByRole("button"));
    const dialog = within(screen.getByRole("dialog", { name: "Inscrire en GQS" }));
    await userEvent.click(dialog.getByRole("button", { name: "Inscrire" }));
    expect(m.recordForPersonAction).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "ref_GQS",
        result: "REGISTERED",
        personIds: ["p_Noé"],
        sessionId: "s_gqs",
        seenDate: "2026-11-20",
      }),
    );
  });

  it("shows the refusal of the server and never offers to pass it", async () => {
    m.recordForPersonAction.mockResolvedValue({
      ok: false,
      error: "Inès Fictif ne peut pas encore s'inscrire au PSE. Il manque : TCAS.",
    });
    await open();
    await userEvent.click(rowOf("Inès").getByRole("button"));
    const dialog = within(screen.getByRole("dialog", { name: "Inscrire au PSE" }));
    await userEvent.type(dialog.getByLabelText(/Jour/), "2026-12-12");
    await userEvent.click(dialog.getByRole("button", { name: "Inscrire" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Il manque : TCAS.");
    expect(dialog.queryByRole("button", { name: "Enregistrer quand même" })).toBeNull();
  });

  it("puts her on a coming post, or on another date with a new mission", async () => {
    const post = {
      id: "m2",
      name: "Marché de Noël",
      date: SOON,
      startTime: "09:00",
      endTime: "12:00",
      place: null,
    };
    m.comingPosts.mockResolvedValue([post as MissionRow]);
    m.placeTraineeAction.mockResolvedValue({ ok: true, data: null });
    await open();
    await userEvent.click(rowOf("Clémence").getByRole("button"));
    const dialog = within(screen.getByRole("dialog", { name: "Choisir un poste" }));
    expect(dialog.getByRole("link", { name: "Une autre date" })).toHaveAttribute(
      "href",
      "/benevoles/missions/nouvelle?personne=P-Clémence",
    );
    await userEvent.click(
      dialog.getByRole("button", {
        name: "Choisir Marché de Noël, Vendredi 20 novembre 2026 de 09:00 à 12:00",
      }),
    );
    expect(m.placeTraineeAction).toHaveBeenCalledWith({
      personId: "p_Clémence",
      missionId: "m2",
    });
  });
});

describe("nobody, or out of the list", () => {
  it("says so", async () => {
    m.traineeBoard.mockResolvedValue(board([]));
    const { unmount } = await open({ etape: "poste" });
    expect(screen.getByText("Personne à cette étape.")).toBeInTheDocument();
    unmount();
    await open();
    expect(screen.getByText("Aucun stagiaire suivi pour l'instant.")).toBeInTheDocument();
  });

  it("one line opens the suspended and inactive ones, with their status", async () => {
    m.traineeBoard.mockResolvedValue(board([START], { withdrawn: 1 }));
    const { unmount } = await open();
    expect(screen.getByRole("link", { name: "1 stagiaire suspendu ou inactif" })).toHaveAttribute(
      "href",
      "/parcours/stagiaires?retrait=1",
    );
    unmount();
    m.traineeBoard.mockResolvedValue(board([{ ...START, status: "SUSPENDED" }], { withdrawn: 1 }));
    await open({ retrait: "1" });
    expect(m.traineeBoard.mock.lastCall?.[2]).toEqual({ withdrawn: true });
    expect(screen.getByRole("heading", { name: "Suspendus ou inactifs" })).toBeInTheDocument();
    expect(rowOf("Noé").getByText("Suspendu")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir les stagiaires actifs" })).toHaveAttribute(
      "href",
      "/parcours/stagiaires",
    );
  });

  it("loads the dates and the posts only when a button needs them", async () => {
    m.traineeBoard.mockResolvedValue(board([GEAR, RESULT]));
    await open();
    expect(m.trainingDates).not.toHaveBeenCalled();
    expect(m.comingPosts).not.toHaveBeenCalled();
  });
});
