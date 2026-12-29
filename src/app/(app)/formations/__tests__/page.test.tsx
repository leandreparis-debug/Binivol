import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Dates from "@/lib/dates";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import Page from "../(inscriptions)/page";
import OldPage from "../(inscriptions)/sessions/page";
import DatePage from "../(inscriptions)/sessions/[id]/page";

const m = vi.hoisted(() => ({
  trainingDates: vi.fn(),
  sessionDetail: vi.fn(),
  listRecentEnrolments: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<typeof Dates>()),
  toParisDay: () => new Date("2026-12-29T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: m.requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/trainingDates", () => ({ trainingDates: m.trainingDates }));
vi.mock("@/server/services/dlusDashboard", () => ({
  listRecentEnrolments: m.listRecentEnrolments,
}));
vi.mock("@/server/services/trainings", () => ({
  sessionDetail: m.sessionDetail,
  entryCandidates: () => Promise.resolve({ people: [], limitReached: true }),
  referenceOptions: () => Promise.resolve([]),
}));
vi.mock("../(inscriptions)/UrgenceSummary", () => ({ UrgenceSummary: () => null }));
vi.mock("../actions", () => ({
  addTrainingDateAction: vi.fn(),
  cancelRecordAction: vi.fn(),
  cancelSessionAction: vi.fn(),
  cancelTrainingDateAction: vi.fn(),
  createSessionAction: vi.fn(),
  editTrainingDateAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
  recordGroupAction: vi.fn(),
  scheduleWishAction: vi.fn(),
  setResultsAction: vi.fn(),
  validateTrainingAction: vi.fn(),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const date = (patch: Partial<TrainingDateRow>): TrainingDateRow => ({
  sessionId: "sess1",
  referenceId: "t1",
  code: "PSE",
  label: "Premiers secours en équipe",
  startDate: day("2026-12-12"),
  endDate: null,
  place: null,
  cancelledAt: null,
  people: [],
  ...patch,
});
const back = { comesBack: true, comesBackAfterMiss: true };
const anne = {
  ...back,
  recordId: "r1",
  ref: "P-00001",
  name: "Anne Exemple",
  result: "REGISTERED" as const,
};
const benoit = {
  ...back,
  recordId: "r2",
  ref: "P-00002",
  name: "Benoît Test",
  result: "PASSED" as const,
};
const chloe = {
  ...back,
  recordId: "r3",
  ref: "P-00003",
  name: "Chloé Démo",
  result: "TO_CONFIRM" as const,
};
const show = async (query: Record<string, string> = {}) =>
  render(await Page({ searchParams: Promise.resolve(query) }));
const block = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePageAccess.mockResolvedValue({ userId: "u1", profiles: new Set() });
  m.trainingDates.mockResolvedValue({ toEnter: [], upcoming: [], past: [] });
});

describe("/formations", () => {
  it("shows three blocks with the names, and « Valider » where a result is missing", async () => {
    m.trainingDates.mockResolvedValue({
      toEnter: [date({ place: "Versailles", people: [anne, benoit, chloe] })],
      upcoming: [
        date({
          sessionId: "sess2",
          code: "PSC",
          startDate: day("2027-01-12"),
          endDate: day("2027-01-13"),
          people: [{ ...anne, recordId: "r4" }],
        }),
      ],
      past: [date({ sessionId: "sess3", code: "TCAU", cancelledAt: day("2026-11-01") })],
    });
    const { container } = await show();
    const toEnter = block("Résultats à saisir");
    expect(toEnter.getByText("3 inscrits")).toBeInTheDocument();
    expect(toEnter.getByText("12/12/2026, Versailles")).toBeInTheDocument();
    expect(toEnter.getByRole("link", { name: /^PSE/ })).toHaveAttribute(
      "href",
      "/formations/sessions/sess1",
    );
    const line = (name: string) => toEnter.getByText(name).closest("li") as HTMLElement;
    expect(line("Anne Exemple")).toHaveTextContent("Résultat à saisir");
    expect(line("Chloé Démo")).toHaveTextContent("À confirmer");
    expect(line("Benoît Test")).toHaveTextContent("Obtenue");
    expect(toEnter.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Valider PSE, Anne Exemple",
      "Valider PSE, Chloé Démo",
    ]);
    const upcoming = block("Dates à venir");
    expect(upcoming.getByText("Du 12/01/2027 au 13/01/2027")).toBeInTheDocument();
    expect(upcoming.getByRole("button", { name: "Valider PSC, Anne Exemple" })).toBeVisible();
    expect(block("Dates passées ou annulées").getByText("Date annulée")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bplaces?\b|session|[·→]/i);
  });

  it("says what to do when there is nothing", async () => {
    await show();
    expect(
      screen.getByText("Aucune date à venir. Ajoute une date pour inscrire quelqu'un."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajouter une date" })).toBeInTheDocument();
    expect(block("Résultats à saisir").getByText("Aucun résultat à saisir.")).toBeInTheDocument();
  });

  it("offers to open an imported day which has no page yet", async () => {
    m.trainingDates.mockResolvedValue({
      toEnter: [date({ sessionId: null, people: [anne] })],
      upcoming: [],
      past: [],
    });
    await show();
    const toEnter = block("Résultats à saisir");
    expect(toEnter.queryByRole("link", { name: /^PSE/ })).toBeNull();
    expect(toEnter.getByRole("button", { name: /^Ouvrir cette date/ })).toBeInTheDocument();
    expect(toEnter.getByRole("button", { name: /^Valider/ })).toBeInTheDocument();
  });

  it("shows the recent registrations first when asked", async () => {
    m.listRecentEnrolments.mockResolvedValue([
      {
        id: "e1",
        at: day("2026-12-20"),
        person: { name: "Anne Exemple", ref: "P-00001" },
        training: "PSE",
        sessionDate: day("2027-01-12"),
        status: "REGISTERED",
      },
    ]);
    await show({ inscriptions: "recentes" });
    expect(screen.getAllByRole("region")[0]).toHaveAccessibleName("Inscriptions récentes");
    expect(screen.getByText("PSE, inscrit le 20/12/2026, pour le 12/01/2027")).toBeInTheDocument();
  });

  it.each([
    [{}, "/formations"],
    [{ inscriptions: "recentes" }, "/formations?inscriptions=recentes"],
  ])("the old address with %j goes to %s, after the access check", async (query, url) => {
    await expect(OldPage({ searchParams: Promise.resolve(query) })).rejects.toThrow(
      `redirect ${url}`,
    );
    expect(m.requirePageAccess).toHaveBeenCalledWith("trainingSession.manage");
  });
});

describe("the page of a date", () => {
  const line = (
    id: string,
    firstName: string,
    result: string,
    cancelledAt: Date | null = null,
  ) => ({
    id,
    personId: `p-${id}`,
    ref: `P-${id}`,
    firstName,
    lastName: "Exemple",
    result,
    date: day("2026-12-12"),
    cancelledAt,
    archived: false,
    comesBack: true,
    comesBackAfterMiss: true,
  });
  const open = async (patch: Record<string, unknown> = {}) => {
    m.sessionDetail.mockResolvedValue({
      id: "sess1",
      referenceId: "t1",
      code: "PSE",
      label: "Premiers secours en équipe",
      startDate: day("2026-12-12"),
      endDate: null,
      place: null,
      pegassUrl: null,
      registered: 1,
      cancelledAt: null,
      cancelReason: null,
      lines: [line("r1", "Anne", "REGISTERED")],
      waiting: [],
      ...patch,
    });
    return render(await DatePage({ params: Promise.resolve({ id: "sess1" }) }));
  };

  it("lists the people, enters results, registers, edits and cancels", async () => {
    const { container } = await open();
    expect(screen.getByRole("button", { name: "Valider PSE, Anne Exemple" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Modifier la date" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cette date est annulée" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Inscrire des personnes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Saisir plusieurs résultats" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bplaces?\b|session|[·→]/i);
  });

  it("enters no result in bulk before the day", async () => {
    await open({ startDate: day("2027-01-12") });
    expect(screen.queryByRole("heading", { name: "Saisir plusieurs résultats" })).toBeNull();
  });

  it.each([
    ["PASSED", "Un résultat est déjà saisi. Cette date ne peut plus être annulée."],
    ["TO_CONFIRM", "Un résultat est à confirmer. Saisis-le avant d'annuler cette date."],
  ])("with a %s line, no cancel button, and says why", async (r, why) => {
    await open({ lines: [line("r1", "Anne", "REGISTERED"), line("r2", "Zoé", r)] });
    expect(screen.queryByRole("button", { name: "Cette date est annulée" })).toBeNull();
    expect(screen.getByText(why)).toBeInTheDocument();
  });

  it("a cancelled date with people left only offers to put them back", async () => {
    await open({
      cancelledAt: day("2026-12-10"),
      cancelReason: "Salle fermée",
      lines: [line("r1", "Anne", "REGISTERED"), line("r2", "Zoé", "REGISTERED", day("2026-12-10"))],
    });
    expect(screen.getByText("Date annulée : Salle fermée")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remettre les inscrits dans À inscrire" }),
    ).toBeInTheDocument();
    for (const name of [/^Valider/, "Modifier la date", "Cette date est annulée"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Inscrire des personnes" })).toBeNull();
  });

  it("marks an archived record, and says that she does not go back", async () => {
    await open({
      lines: [
        line("r1", "Anne", "REGISTERED"),
        { ...line("r2", "Zoé", "REGISTERED"), archived: true, comesBack: false },
      ],
    });
    expect(screen.getByRole("link", { name: "Zoé Exemple" }).closest("li")).toHaveTextContent(
      "Fiche archivée",
    );
    expect(screen.getByRole("link", { name: "Anne Exemple" }).closest("li")).not.toHaveTextContent(
      "Fiche archivée",
    );
    await userEvent.click(screen.getByRole("button", { name: "Cette date est annulée" }));
    expect(
      screen.getByText(
        "1 inscrit sur 2 revient dans À inscrire. Pas dans la liste ensuite : Zoé Exemple.",
      ),
    ).toBeInTheDocument();
  });

  it("says when some people are missing from the list to register", async () => {
    await open();
    expect(screen.getByText(/La liste est trop longue/)).toBeInTheDocument();
  });
});
