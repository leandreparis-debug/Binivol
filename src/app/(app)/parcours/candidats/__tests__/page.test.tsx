import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateCard } from "@/server/services/candidacies";
import { toParisDay } from "@/lib/dates";
import Page from "../page";

const { candidacyBoard } = vi.hoisted(() => ({ candidacyBoard: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", profiles: new Set(["DIAMANT"]) }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/candidacies", () => ({ candidacyBoard }));
vi.mock("../NewCandidateDialog", () => ({
  NewCandidateDialog: () => <button type="button">Nouveau candidat</button>,
}));

const inDays = (days: number) => new Date(toParisDay().getTime() + days * 86_400_000);
let n = 0;
const card = (firstName: string, rest: Partial<CandidateCard> = {}): CandidateCard => {
  n += 1;
  return {
    candidacyId: `c${String(n)}`,
    personId: `p${String(n)}`,
    ref: `P-0000${String(n)}`,
    legacyRef: null,
    firstName,
    lastName: "Fictif",
    stage: "FIRST_CONTACT",
    nextAction: null,
    followUpAt: null,
    followUp: "none",
    owner: "Maé Démo",
    idleDays: 0,
    source: null,
    ...rest,
  };
};
const show = (cards: CandidateCard[]) => {
  candidacyBoard.mockResolvedValue({
    cards,
    stats: { byStage: {}, overdue: 0, finalizedLast12Months: 0 },
    owners: [{ id: "user_mae", name: "Maé Démo" }],
    sources: ["Forum", "Site internet"],
  });
};
const open = async (query: Record<string, string> = {}) =>
  render(await Page({ searchParams: Promise.resolve(query) }));
const list = (name = "Tous les candidats") => within(screen.getByRole("region", { name }));
const names = (region = list()) =>
  region.queryAllByRole("listitem").map((li) => /^\S+/.exec(li.textContent)?.[0]);
const steps = () => within(screen.getByRole("navigation", { name: "Où en sont-ils ?" }));

beforeEach(() => {
  n = 0;
  vi.clearAllMocks();
  show([]);
});

describe("what the address asks", () => {
  const everybody = {
    owner: "all",
    overdueOnly: false,
    source: null,
    showAbandoned: false,
    gaiaOnly: false,
  };
  it.each([
    ["everybody by default", {}, {}],
    ["everybody, the old way", { responsable: "tous" }, {}],
    ["only mine", { responsable: "moi" }, { owner: "me" }],
    ["those of somebody", { responsable: "user_mae" }, { owner: "user_mae" }],
    ["an unreadable owner is ignored", { responsable: "x'; --" }, {}],
    ["only the late ones", { retard: "1" }, { overdueOnly: true }],
    ["one source", { source: "Forum" }, { source: "Forum" }],
    ["with the abandoned ones", { abandons: "1" }, { showAbandoned: true }],
    ["to create in Gaia", { gaia: "1" }, { gaiaOnly: true }],
  ])("%s", async (_, query, filters) => {
    await open(query);
    expect(candidacyBoard).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      ...everybody,
      ...filters,
    });
  });
});

describe("the list", () => {
  it("late first, then today, planned, without a date, and the abandoned last", async () => {
    show([
      card("Sans"),
      card("Arrêt", { stage: "ABANDONED" }),
      card("Prévue", { followUp: "planned", followUpAt: inDays(6) }),
      card("Récente", { followUp: "overdue", followUpAt: inDays(-1) }),
      card("Jour", { followUp: "today", followUpAt: inDays(0) }),
      card("Ancienne", { followUp: "overdue", followUpAt: inDays(-9), stage: "FILE" }),
    ]);
    await open({ abandons: "1" });
    expect(names(list("Candidats filtrés"))).toEqual([
      "Ancienne",
      "Récente",
      "Jour",
      "Prévue",
      "Sans",
      "Arrêt",
    ]);
  });

  it("a row says why, says the step, and opens the arrival of the person", async () => {
    show([
      card("Ascelin", {
        followUp: "overdue",
        followUpAt: inDays(-3),
        nextAction: "Proposer une rencontre",
        stage: "MEETING",
      }),
    ]);
    await open();
    const row = list().getByRole("link");
    expect(row).toHaveAttribute("href", "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee");
    expect(row).toHaveTextContent("Ascelin Fictif");
    expect(row).toHaveTextContent(/À rappeler depuis le \d/);
    expect(row).toHaveTextContent("Proposer une rencontre");
    expect(row).toHaveTextContent("Rencontre, avec Maé Démo");
  });

  it("NIVOL à ajouter at Gaia", async () => {
    show([
      card("Josselin", {
        stage: "GAIA",
        nextAction: "Créer le compte Gaia et obtenir le NIVOL",
      }),
      card("Fleur", { stage: "GAIA", nextAction: "Rappeler le siège" }),
    ]);
    await open();
    const [first, second] = list().getAllByRole("link");
    expect(first).toHaveTextContent("NIVOL à ajouter");
    expect(first).not.toHaveTextContent("Créer le compte");
    expect(second).toHaveTextContent("NIVOL à ajouter");
    expect(second).toHaveTextContent("Rappeler le siège");
  });
});

describe("Où en sont-ils ?", () => {
  const cards = () => [
    card("Ascelin"),
    card("Adalbaude", { stage: "CONFIRMED" }),
    card("Philomène", { stage: "CONFIRMED" }),
    card("Arrêt", { stage: "ABANDONED" }),
  ];

  it("counts the listed people at each step", async () => {
    show(cards());
    await open({ abandons: "1" });
    expect(
      steps()
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Contact1", "Rencontre0", "Engagé2", "Dossier0", "Gaia0"]);
  });

  it("step filter: keeps the other filters, and the chosen step gives everybody back", async () => {
    show(cards());
    await open({ responsable: "moi", etape: "CONFIRMED" });
    expect(names(list("Engagement confirmé"))).toEqual(["Adalbaude", "Philomène"]);
    expect(steps().getByRole("link", { name: /Contact/ })).toHaveAttribute(
      "href",
      "/parcours/candidats?responsable=moi&etape=FIRST_CONTACT",
    );
    const chosen = steps().getByRole("link", { name: /Engagé/ });
    expect(chosen).toHaveAttribute("aria-current", "true");
    expect(chosen).toHaveAttribute("href", "/parcours/candidats?responsable=moi");
  });

  it("empty step", async () => {
    show(cards());
    await open({ etape: "GAIA" });
    expect(screen.getByText("Personne à cette étape.")).toBeInTheDocument();
  });
});

describe("the filters", () => {
  const filters = () => within(screen.getByRole("navigation", { name: "Filtrer les candidats" }));

  it.each([
    ["Seulement avec moi", { responsable: "moi" }, "responsable=moi"],
    ["Relances en retard", { retard: "1" }, "retard=1"],
    ["À créer dans Gaia", { gaia: "1" }, "gaia=1"],
    ["Avec les abandons", { abandons: "1" }, "abandons=1"],
  ])("« %s » is put on, then off", async (name, query, param) => {
    const { unmount } = await open({ etape: "FILE" });
    const off = filters().getByRole("link", { name });
    expect(off).not.toHaveAttribute("aria-current");
    expect(new URL(off.getAttribute("href") ?? "", "http://x").search).toContain(param);
    expect(off.getAttribute("href")).toContain("etape=FILE");
    unmount();
    await open(query);
    const on = filters().getByRole("link", { name });
    expect(on).toHaveAttribute("aria-current", "true");
    expect(on).toHaveAttribute("href", "/parcours/candidats");
  });

  it("an old link to somebody's candidates says whose, and can be undone", async () => {
    await open({ responsable: "user_mae" });
    expect(filters().getByRole("link", { name: "Avec Maé Démo" })).toHaveAttribute(
      "href",
      "/parcours/candidats",
    );
  });

  it("a source from the address is chosen in the field", async () => {
    await open({ source: "forum" });
    expect(screen.getByLabelText("Source")).toHaveValue("Forum");
  });

  it("says when nothing matches, and gives everybody back", async () => {
    await open({ retard: "1" });
    expect(screen.getByText("Personne avec ces filtres.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir tous les candidats" })).toHaveAttribute(
      "href",
      "/parcours/candidats",
    );
  });

  it("says when there is nobody at all", async () => {
    await open();
    expect(screen.getByText("Aucun candidat pour l'instant.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Voir tous les candidats" })).toBeNull();
  });
});
