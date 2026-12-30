import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  loadTrainingNeeds: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: m.replace }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<typeof Dates>()),
  toParisDay: () => new Date("2026-12-29T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: m.requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/trainingDates", () => ({ trainingDates: m.trainingDates }));
vi.mock("@/server/services/trainingNeeds", () => ({ loadTrainingNeeds: m.loadTrainingNeeds }));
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
  cancelTrainingDateAction: vi.fn(),
  editTrainingDateAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
  recordGroupAction: vi.fn(),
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
const block = (name: string | RegExp) => within(screen.getByRole("region", { name }));
const list = (name = "Toutes les dates") => block(name);
/** Beside the list, on a computer. */
const detail = (name: string | RegExp) => block(name);
const screenIs = (narrow: boolean) => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: narrow,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
};

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePageAccess.mockResolvedValue({ userId: "u1", profiles: new Set() });
  m.trainingDates.mockResolvedValue({ toEnter: [], upcoming: [], past: [] });
  m.loadTrainingNeeds.mockResolvedValue([]);
  screenIs(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("/formations", () => {
  const pseDate = date({ place: "Versailles", people: [benoit, anne, chloe] });
  const psc = date({
    sessionId: "sess2",
    code: "PSC",
    label: "Premiers secours citoyen",
    startDate: day("2027-01-12"),
    endDate: day("2027-01-13"),
    people: [{ ...anne, recordId: "r4" }],
  });
  const past = date({ sessionId: "sess3", code: "TCAU", label: "Urgence", people: [benoit] });
  const three = () => {
    m.trainingDates.mockResolvedValue({ toEnter: [pseDate], upcoming: [psc], past: [past] });
  };

  it("three counters: two show their dates alone, the third opens « À inscrire »", async () => {
    three();
    const person = (personId: string) => ({ personId });
    m.loadTrainingNeeds.mockResolvedValue([
      { people: [person("p1"), person("p2")] },
      { people: [person("p1")] },
    ]);
    await show({ voir: "resultats" });
    const cards = within(screen.getByRole("navigation", { name: "Choisir quoi afficher" }));
    expect(cards.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Résultats1date à saisir", "/formations"],
      ["À venir1prévue", "/formations?voir=a-venir"],
      // Once each, whatever the number of trainings.
      ["À inscrire2personnes en attente", "/formations/a-inscrire"],
    ]);
    expect(cards.getByRole("link", { name: /^Résultats/ })).toHaveAttribute("aria-current", "true");
    expect(list("Résultats à saisir").getAllByRole("link")).toHaveLength(1);
  });

  it("the list: what waits first, then what comes, the past ones folded; no names", async () => {
    three();
    const { container } = await show();
    const rows = list().getAllByRole("link");
    expect(rows.map((a) => a.getAttribute("href"))).toEqual([
      "/formations?date=sess1",
      "/formations?date=sess2",
      "/formations?date=sess3",
    ]);
    expect(rows[0]).toHaveTextContent(/PSE.*Samedi 12 décembre.*Versailles.*Résultats à saisir/);
    expect(rows[1]).toHaveTextContent(/PSC.*Du mardi 12 au mercredi 13 janvier 2027.*1 inscrit/);
    const folded = list().getByText("Dates passées ou annulées (1)").closest("details");
    expect(folded).not.toHaveAttribute("open");
    expect(within(folded as HTMLElement).getAllByRole("link")).toEqual([rows[2]]);
    expect(list().queryByText("Anne Exemple")).toBeNull();
    expect(container.textContent).not.toMatch(/\bplaces?\b|session|[·→]/i);
  });

  it("a cancelled date that still holds people waits too, before those to come", async () => {
    m.trainingDates.mockResolvedValue({
      toEnter: [pseDate],
      upcoming: [psc],
      past: [
        date({ sessionId: "sess4", cancelledAt: day("2026-11-01"), people: [anne] }),
        date({ sessionId: "sess5", cancelledAt: day("2026-11-01") }),
      ],
    });
    await show({ date: "sess4" });
    expect(
      list()
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")?.split("=")[1]),
    ).toEqual(["sess1", "sess4", "sess2", "sess5"]);
    const shown = detail(/^PSE/);
    expect(shown.getByText("Date annulée")).toBeInTheDocument();
    expect(shown.getByText(/encore inscrites à cette date annulée/)).toBeInTheDocument();
    expect(shown.queryByRole("button", { name: /^Valider/ })).toBeNull();
  });

  it("nothing chosen: the first date is beside the list, those to validate first", async () => {
    three();
    await show();
    // Not chosen, but shown: marked where both are on screen.
    expect(list().queryByRole("link", { current: true })).toBeNull();
    const [first, second] = list().getAllByRole("link");
    expect(first).toHaveClass("lg:bg-band", "lg:inset-ring-ink");
    expect(second).not.toHaveClass("lg:bg-band");
    const shown = detail("PSE Premiers secours en équipe");
    expect(shown.getByText("Samedi 12 décembre, Versailles")).toBeInTheDocument();
    expect(shown.getByText("3 inscrits")).toBeInTheDocument();
    expect(shown.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Valider PSE, Anne Exemple",
      "Valider PSE, Chloé Démo",
    ]);
    const line = (name: string) => shown.getByText(name).closest("li");
    expect(line("Anne Exemple")).toHaveTextContent("Résultat à saisir");
    expect(line("Chloé Démo")).toHaveTextContent("À confirmer");
    const done = shown.getByText("1 résultat saisi").closest("details");
    expect(done).not.toHaveAttribute("open");
    expect(done).toContainElement(shown.getByText("Benoît Test"));
    expect(line("Benoît Test")).toHaveTextContent("Obtenue");
    expect(shown.getByRole("link", { name: /^Ouvrir cette date/ })).toHaveAttribute(
      "href",
      "/formations/sessions/sess1",
    );
  });

  it("the chosen date is marked in the list, and its block unfolded", async () => {
    three();
    await show({ date: "sess3" });
    const row = list().getByRole("link", { current: true });
    expect(row).toHaveAttribute("href", "/formations?date=sess3");
    expect(row.closest("details")).toHaveAttribute("open");
    // Nobody waits: the results are what there is to see.
    expect(detail(/^TCAU/).getByText("1 résultat saisi").closest("details")).toHaveAttribute(
      "open",
    );
  });

  it("a counter keeps the chosen date, and a date keeps the counter", async () => {
    three();
    await show({ voir: "a-venir", date: "sess1" });
    expect(list("Dates à venir").getByRole("link")).toHaveAttribute(
      "href",
      "/formations?voir=a-venir&date=sess2",
    );
    expect(detail(/^PSE/)).toBeDefined();
  });

  it("an address of a date that is gone says so", async () => {
    three();
    await show({ date: "autre" });
    expect(
      detail("Date introuvable").getByText("Elle n'est plus dans la liste."),
    ).toBeInTheDocument();
  });

  it("on a phone the list alone, then the date in a window, closed towards the list", async () => {
    three();
    screenIs(true);
    const { unmount } = await show();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Valider/ })).toBeNull();
    unmount();
    await show({ voir: "resultats", date: "sess1" });
    const window = within(screen.getByRole("dialog", { name: "PSE" }));
    expect(window.getByRole("button", { name: "Valider PSE, Anne Exemple" })).toBeInTheDocument();
    await userEvent.click(window.getByRole("button", { name: "Fermer" }));
    expect(m.replace).toHaveBeenCalledWith("/formations?voir=resultats", { scroll: false });
    expect(screen.getByRole("link", { current: true, name: /PSE/ })).toHaveFocus();
  });

  it("the past dates stay unfolded once the window of one of them is closed", async () => {
    three();
    const page = async (date?: string) => (
      <>{await Page({ searchParams: Promise.resolve(date ? { date } : {}) })}</>
    );
    const view = render(await page());
    const folded = () =>
      list()
        .getByText(/^Dates passées/)
        .closest("details");
    expect(folded()).not.toHaveAttribute("open");
    view.rerender(await page("sess3"));
    expect(folded()).toHaveAttribute("open");
    // Its row takes the focus back: it has to be on screen.
    view.rerender(await page());
    expect(folded()).toHaveAttribute("open");
  });

  it("says what to do when there is nothing", async () => {
    await show();
    expect(
      screen.getByText("Aucune date pour l'instant. Ajoute une date pour inscrire quelqu'un."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajouter une date" })).toBeInTheDocument();
    expect(screen.queryByText(/^Dates passées/)).toBeNull();
  });

  it.each([
    ["resultats", "Résultats à saisir", "Aucun résultat à saisir."],
    ["a-venir", "Dates à venir", "Aucune date à venir. Ajoute une date pour inscrire quelqu'un."],
  ])("an empty counter (%s) says so", async (voir, name, text) => {
    await show({ voir });
    expect(list(name).getByText(text)).toBeInTheDocument();
  });

  it("offers to open an imported day which has no page yet", async () => {
    m.trainingDates.mockResolvedValue({
      toEnter: [date({ sessionId: null, people: [anne] })],
      upcoming: [],
      past: [],
    });
    await show({ date: "t1_2026-12-12" });
    expect(list().getByRole("link", { current: true })).toBeInTheDocument();
    const shown = detail(/^PSE/);
    expect(shown.queryByRole("link", { name: /^Ouvrir/ })).toBeNull();
    expect(shown.getByRole("button", { name: /^Ouvrir cette date/ })).toBeInTheDocument();
    expect(shown.getByRole("button", { name: /^Valider/ })).toBeInTheDocument();
  });

  it("the address of an imported day still finds it once it has a page", async () => {
    three();
    await show({ date: "t1_2026-12-12" });
    expect(list().getByRole("link", { current: true })).toHaveAttribute(
      "href",
      "/formations?date=sess1",
    );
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
    expect(screen.getByRole("button", { name: "Annuler cette date" })).toBeInTheDocument();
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
    expect(screen.queryByRole("button", { name: "Annuler cette date" })).toBeNull();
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
    for (const name of [/^Valider/, "Modifier la date", "Annuler cette date"])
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
    await userEvent.click(screen.getByRole("button", { name: "Annuler cette date" }));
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
