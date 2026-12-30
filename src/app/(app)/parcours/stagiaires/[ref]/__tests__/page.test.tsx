import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { personHref } from "@/lib/personTabs";
import type { TraineePage } from "@/server/services/trainees";
import type { ModuleStep, TraineeSteps } from "@/server/trainees";
import Page from "../page";

const m = vi.hoisted(() => ({
  traineePage: vi.fn(),
  personJournal: vi.fn(),
  lookupPerson: vi.fn(),
  comingPosts: vi.fn(),
  lines: { current: [] as object[] },
  setGearAction: vi.fn(),
  refresh: vi.fn(),
  stopTrackAction: vi.fn(),
  addCommentAction: vi.fn(),
  archiveCommentAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: m.refresh }),
  unstable_rethrow: vi.fn(),
  notFound: () => {
    throw new Error("404");
  },
  forbidden: () => {
    throw new Error("403");
  },
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<object>()),
  toParisDay: () => new Date("2026-11-04T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/personProfile", () => ({
  lookupPerson: m.lookupPerson,
  personHeader: () =>
    Promise.resolve({
      person: {
        id: "p1",
        ref: "P-00001",
        firstName: "Louise",
        lastName: "Martel",
        birthName: null,
        usageName: null,
        status: "ACTIVE",
        nivol: "00001234567A",
        phone: "+33639980045",
        email: "louise.martel@exemple.test",
        entryDate: new Date("2026-09-01T00:00:00.000Z"),
        leftAt: null,
        leftReason: null,
        archivedAt: null,
        isTrainer: null,
        notes: "Note fictive",
      },
      age: 24,
      minor: false,
      perimeters: [],
      alertDays: 60,
      permissions: { readFollowUp: true },
    }),
  personTrainings: () => Promise.resolve({ groups: [{ lines: m.lines.current }] }),
}));
vi.mock("@/server/services/trainees", () => ({
  traineePage: m.traineePage,
  PSE_CODES: ["PSE"],
}));
vi.mock("@/server/services/parcours", () => ({ comingPosts: m.comingPosts }));
vi.mock("@/server/services/journal", () => ({ personJournal: m.personJournal }));
vi.mock("@/server/services/trainingDates", () => ({
  trainingDates: () => Promise.resolve({ upcoming: [] }),
}));
vi.mock("@/server/services/trainings", () => ({
  referenceOptions: () =>
    Promise.resolve([{ id: "ref_PSE", code: "PSE", label: "Premiers secours en équipe" }]),
}));
vi.mock("../../../../formations/actions", () => ({ recordForPersonAction: vi.fn() }));
vi.mock("../../actions", () => ({
  setGearAction: m.setGearAction,
  stopTrackAction: m.stopTrackAction,
  placeTraineeAction: vi.fn(),
}));
vi.mock("../../../../benevoles/[ref]/journalActions", () => ({
  addCommentAction: m.addCommentAction,
  archiveCommentAction: m.archiveCommentAction,
}));

const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const PAST = at("2026-10-01");
const SOON = at("2026-11-20");
const moduleStep = (code: string, state: ModuleStep["state"] = "DONE"): ModuleStep => ({
  referenceId: `ref_${code}`,
  code,
  label: `Libellé ${code}`,
  state,
  on: state === "PLANNED" ? SOON : state === "DONE" ? PAST : null,
  recordId: state === "PLANNED" ? `r_${code}` : null,
  awaitsResult: false,
});
const line = (id: string, on: Date) => ({ id, date: on, lastDay: on, comesBackAfterMiss: true });
const noPost = { state: "MISSING", on: null, missionId: null, name: null } as const;
const noGear = { state: "MISSING", on: null } as const;
const noPse = {
  state: "MISSING",
  on: null,
  recordId: null,
  sessionId: null,
  awaitsResult: false,
} as const;
const READY: TraineeSteps = {
  modules: ["CRB", "GQS", "TCAU", "TCAS"].map((code) => moduleStep(code)),
  gear: { state: "DONE", on: PAST },
  post: { state: "DONE", on: PAST, missionId: "m1", name: "Cross du collège" },
  pse: noPse,
  missing: [],
  ready: true,
  next: "PSE",
};
const show = (steps: Partial<TraineeSteps>, data: Partial<TraineePage> = {}) => {
  m.traineePage.mockResolvedValue({
    startedOn: PAST,
    gearPlannedOn: null,
    gearDoneOn: null,
    pseWish: false,
    steps: { ...READY, ...steps },
    ...data,
  });
};
const params = Promise.resolve({ ref: "P-00001" });
const open = async (query: Record<string, string> = {}) =>
  render(
    await Page({
      params,
      searchParams: Promise.resolve(query),
    }),
  );
const region = (name: string) => within(screen.getByRole("region", { name }));
const lineOf = (name: string, title: string) => {
  const li = region(name)
    .getAllByRole("listitem")
    .find((el) => el.textContent.startsWith(title));
  if (!li) throw new Error(title);
  return li;
};

beforeEach(() => {
  vi.clearAllMocks();
  m.lines.current = [];
  m.lookupPerson.mockResolvedValue({ status: "ok", personId: "p1", facts: {}, access: "full" });
  m.personJournal.mockResolvedValue({ entries: [], total: 0 });
  m.comingPosts.mockResolvedValue([]);
  show({});
});

describe("who has a page", () => {
  it("an ended track leads to the person page", async () => {
    m.traineePage.mockResolvedValue(null);
    await expect(open()).rejects.toThrow("redirect /benevoles/P-00001");
  });

  it("somebody unknown is not found", async () => {
    m.lookupPerson.mockResolvedValue({ status: "notFound" });
    await expect(open()).rejects.toThrow("404");
  });

  it("her name, her two tabs, her contacts and her own page", async () => {
    m.personJournal.mockResolvedValue({ entries: [], total: 2 });
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Louise Martel");
    const tabs = within(screen.getByRole("navigation", { name: "Étapes ou journal" }));
    expect(tabs.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Étapes", "/parcours/stagiaires/P-00001"],
      ["Journal 2", "/parcours/stagiaires/P-00001?onglet=journal"],
    ]);
    expect(screen.getByRole("link", { name: "Appeler Louise Martel" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Écrire à Louise Martel" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir sa fiche" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001",
    );
  });
});

describe("the steps", () => {
  it("at the start: a button per step, the post and the PSE wait", async () => {
    show({
      modules: [moduleStep("CRB"), moduleStep("GQS", "MISSING")],
      gear: noGear,
      post: noPost,
      ready: false,
      missing: [
        { kind: "MODULE", referenceId: "ref_GQS", code: "GQS", label: "GQS" },
        { kind: "GEAR" },
        { kind: "POST" },
      ],
      next: "MODULE",
    });
    await open();
    expect(lineOf("Tronc commun", "CRB")).toHaveTextContent("Fait le 1er octobre");
    expect(
      within(lineOf("Tronc commun", "GQS")).getByRole("button", {
        name: "Inscrire en GQS, Louise Martel",
      }),
    ).toBeInTheDocument();
    expect(
      within(lineOf("Terrain", "Découverte du matériel")).getByRole("button"),
    ).toHaveTextContent("Fixer une date");
    const post = lineOf("Terrain", "Stagiaire sur un poste de secours");
    expect(post).toHaveTextContent("Après la découverte du matériel");
    expect(within(post).queryByRole("button")).toBeNull();
    expect(
      region("PSE").getByText("Encore à régler : GQS, matériel, poste de secours."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Inscrire au PSE/ })).toBeNull();
    expect(m.comingPosts).not.toHaveBeenCalled();
  });

  it("the post is to choose once the gear is done, then leads to the mission", async () => {
    show({ post: noPost, ready: false, missing: [{ kind: "POST" }], next: "POST" });
    const { unmount } = await open();
    expect(
      within(lineOf("Terrain", "Stagiaire sur")).getByRole("button", {
        name: "Choisir un poste, Louise Martel",
      }),
    ).toBeInTheDocument();
    unmount();
    show({ post: { state: "PLANNED", on: SOON, missionId: "m2", name: "Marché de Noël" } });
    await open();
    const post = within(lineOf("Terrain", "Stagiaire sur"));
    expect(post.getByText("Prévu le 20 novembre, Marché de Noël")).toBeInTheDocument();
    expect(post.getByRole("link", { name: "Voir la mission Marché de Noël" })).toHaveAttribute(
      "href",
      "/benevoles/missions/m2",
    );
  });

  it("a past post still to confirm leads to its mission, and offers no other post", async () => {
    show({
      post: { state: "MISSING", on: PAST, missionId: "m2", name: "Cross", awaitsPresence: true },
      ready: false,
      missing: [{ kind: "POST" }],
      next: "VIEW",
    });
    await open();
    const post = within(lineOf("Terrain", "Stagiaire sur"));
    expect(post.getByText("Présence à confirmer, Cross")).toBeInTheDocument();
    expect(post.getByRole("link", { name: "Voir la mission Cross" })).toBeInTheDocument();
    expect(post.queryByRole("button")).toBeNull();
    expect(m.comingPosts).not.toHaveBeenCalled();
  });

  it("a planned module is validated with its line", async () => {
    m.lines.current = [line("r_TCAS", SOON)];
    show({ modules: [moduleStep("TCAS", "PLANNED")] });
    await open();
    expect(
      within(lineOf("Tronc commun", "TCAS")).getByRole("button", {
        name: "Valider TCAS, Louise Martel",
      }),
    ).toBeInTheDocument();
  });

  it("both tracks in order: « Inscrire au PSE »", async () => {
    await open();
    expect(region("PSE").getByText("Les deux parcours sont en ordre.")).toBeInTheDocument();
    expect(
      region("PSE").getByRole("button", { name: "Inscrire au PSE, Louise Martel" }),
    ).toBeInTheDocument();
  });

  it("comes back: her arrival first, with the way to it", async () => {
    show({ missing: [{ kind: "ARRIVAL" }], ready: false, next: "ARRIVAL" });
    await open();
    const pse = region("PSE");
    expect(pse.getByText("Encore à régler : arrivée.")).toBeInTheDocument();
    expect(pse.getByRole("link", { name: "Finir l'arrivée" })).toHaveAttribute(
      "href",
      personHref("P-00001", "arrivee"),
    );
    expect(pse.queryByRole("button", { name: /Inscrire au PSE/ })).toBeNull();
  });

  it("registered, but a step came undone: to check, and no second registration", async () => {
    m.lines.current = [line("r_PSE", SOON)];
    show({
      modules: [moduleStep("TCAS", "MISSING")],
      missing: [{ kind: "MODULE", referenceId: "ref_TCAS", code: "TCAS", label: "TCAS" }],
      ready: false,
      pse: { ...noPse, state: "REGISTERED", on: SOON, recordId: "r_PSE" },
      next: "MODULE",
    });
    await open();
    const pse = region("PSE");
    expect(pse.getByText("Inscription prise pour le 20 novembre.")).toBeInTheDocument();
    expect(pse.getByText("Inscription au PSE à vérifier. Il manque : TCAS.")).toBeInTheDocument();
    expect(pse.getByRole("button", { name: "Valider PSE, Louise Martel" })).toBeInTheDocument();
    expect(pse.queryByRole("button", { name: /Inscrire/ })).toBeNull();
  });
});

describe("the gear", () => {
  const dialog = () => within(screen.getByRole("dialog", { name: "Découverte du matériel" }));

  it("« Valider » refuses a future day, before the server", async () => {
    show({ gear: { state: "PLANNED", on: SOON } });
    await open();
    await userEvent.click(
      screen.getByRole("button", { name: "Valider la découverte du matériel, Louise Martel" }),
    );
    const day = dialog().getByLabelText(/Faite le/);
    // Planned later than today: today is proposed.
    expect(day).toHaveValue("2026-11-04");
    await userEvent.clear(day);
    await userEvent.type(day, "2026-11-20");
    await userEvent.click(dialog().getByRole("button", { name: "Enregistrer" }));
    expect(await dialog().findByText("Cette date est dans le futur.")).toBeInTheDocument();
    expect(m.setGearAction).not.toHaveBeenCalled();
    await userEvent.clear(day);
    await userEvent.type(day, "2026-11-03");
    m.setGearAction.mockResolvedValue({ ok: true, data: null });
    await userEvent.click(dialog().getByRole("button", { name: "Enregistrer" }));
    expect(m.setGearAction).toHaveBeenCalledWith({
      personId: "p1",
      step: "DONE",
      on: "2026-11-03",
      seen: { state: "PLANNED", on: "2026-11-20" },
    });
  });

  it("a day to come is not in the past; one already done can be said at once", async () => {
    show({ gear: noGear });
    await open();
    await userEvent.click(screen.getByRole("button", { name: /Fixer une date/ }));
    await userEvent.type(dialog().getByLabelText(/Prévue le/), "2026-11-01");
    await userEvent.click(dialog().getByRole("button", { name: "Enregistrer" }));
    expect(
      await dialog().findByText("Choisis une date à partir d'aujourd'hui."),
    ).toBeInTheDocument();
    await userEvent.click(dialog().getByRole("radio", { name: "Faite" }));
    expect(dialog().getByLabelText(/Faite le/)).toHaveValue("2026-11-04");
    expect(dialog().queryByRole("button", { name: "Effacer la date" })).toBeNull();
  });

  it("a date entered by mistake is taken away", async () => {
    m.setGearAction.mockResolvedValue({ ok: true, data: null });
    await open();
    await userEvent.click(
      screen.getByRole("button", { name: "Corriger la découverte du matériel, Louise Martel" }),
    );
    await userEvent.click(dialog().getByRole("button", { name: "Effacer la date" }));
    expect(m.setGearAction).toHaveBeenCalledWith({
      personId: "p1",
      step: "CLEARED",
      seen: { state: "DONE", on: "2026-10-01" },
    });
  });

  it("changed by somebody else: « Recharger », then the window shows and sends the new state", async () => {
    show({ gear: noGear });
    const { rerender } = await open();
    await userEvent.click(screen.getByRole("button", { name: /Fixer une date/ }));
    await userEvent.type(dialog().getByLabelText(/Prévue le/), "2026-11-10");
    m.setGearAction.mockResolvedValue({
      ok: false,
      error: "Le matériel a changé entre-temps. Recharge la page.",
    });
    await userEvent.click(dialog().getByRole("button", { name: "Enregistrer" }));
    expect(await dialog().findByRole("alert")).toHaveTextContent("a changé entre-temps");
    await userEvent.click(dialog().getByRole("button", { name: "Recharger" }));
    expect(m.refresh).toHaveBeenCalled();
    show({ gear: { state: "PLANNED", on: SOON } });
    rerender(await Page({ params, searchParams: Promise.resolve({}) }));
    expect(dialog().queryByRole("alert")).toBeNull();
    await userEvent.click(dialog().getByRole("radio", { name: "Prévue" }));
    expect(dialog().getByLabelText(/Prévue le/)).toHaveValue("2026-11-20");
  });
});

describe("« Ne vise pas le PSE »", () => {
  const ask = async () => {
    await userEvent.click(
      screen.getByRole("button", { name: "Ne vise pas le PSE, Louise Martel" }),
    );
    return within(screen.getByRole("dialog", { name: "Ne vise pas le PSE ?" }));
  };

  it("says what stays, then ends the track", async () => {
    m.stopTrackAction.mockResolvedValue({ ok: true, data: null });
    m.lines.current = [line("r_PSE", SOON)];
    show(
      { pse: { ...noPse, state: "REGISTERED", on: SOON, recordId: "r_PSE" } },
      { pseWish: true },
    );
    await open();
    const dialog = await ask();
    for (const text of [
      "Louise Martel quitte la liste des stagiaires. Ses formations et son journal restent.",
      "Son inscription au PSE du 20 novembre reste.",
      "Sa demande de PSE reste.",
    ])
      expect(dialog.getByText(text)).toBeInTheDocument();
    expect(m.stopTrackAction).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "Arrêter le parcours" }));
    expect(m.stopTrackAction).toHaveBeenCalledWith({ personId: "p1" });
  });

  it("ended by somebody else since: « Recharger »", async () => {
    m.stopTrackAction.mockResolvedValue({
      ok: false,
      error: "Son parcours n'est plus ouvert. Recharge la page.",
    });
    await open();
    const dialog = await ask();
    await userEvent.click(dialog.getByRole("button", { name: "Arrêter le parcours" }));
    await userEvent.click(await dialog.findByRole("button", { name: "Recharger" }));
    expect(m.refresh).toHaveBeenCalled();
  });

  it("says nothing of a registration or a request she has not", async () => {
    await open();
    const dialog = await ask();
    expect(dialog.queryByText(/inscription au PSE|demande de PSE/)).toBeNull();
  });
});

describe("the journal", () => {
  const entry = {
    id: "c1",
    author: "Sofia Lambert",
    at: new Date("2026-10-14T10:00:00.000Z"),
    body: "Disponible le week-end",
  };

  it("adds and removes a comment: the journal of the person page", async () => {
    m.addCommentAction.mockResolvedValue({ ok: true, data: { id: "c2" } });
    m.archiveCommentAction.mockResolvedValue({ ok: true, data: null });
    m.personJournal.mockResolvedValue({ entries: [entry], total: 1 });
    await open({ onglet: "journal" });
    expect(screen.queryByRole("region", { name: "Tronc commun" })).toBeNull();
    const field = screen.getByRole("textbox", { name: /Ajouter un commentaire/ });
    await userEvent.type(field, "Très à l'aise");
    await userEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(m.addCommentAction).toHaveBeenCalledWith({ personId: "p1", body: "Très à l'aise" });
    await waitFor(() => {
      expect(field).toHaveValue("");
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Retirer le commentaire du 14 octobre 2026" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Retirer" }),
    );
    expect(m.archiveCommentAction).toHaveBeenCalledWith({ commentId: "c1" });
  });

  it("« Voir plus » stays on this page", async () => {
    m.personJournal.mockResolvedValue({ entries: [entry], total: 30 });
    await open({ onglet: "journal" });
    expect(screen.getByRole("link", { name: "Voir plus" })).toHaveAttribute(
      "href",
      "/parcours/stagiaires/P-00001?onglet=journal&journal=tout",
    );
  });
});
