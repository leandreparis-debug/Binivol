import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Dates from "@/lib/dates";
import type * as Trainees from "@/server/services/trainees";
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
  entryCandidates: vi.fn(),
  replace: vi.fn(),
  recordGroup: vi.fn(),
  cancelRecord: vi.fn(),
  cancelDate: vi.fn(),
  validate: vi.fn(),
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
  entryCandidates: m.entryCandidates,
  referenceOptions: () => Promise.resolve([]),
}));
vi.mock("@/server/services/trainees", async (original) => ({
  ...(await original<typeof Trainees>()),
  pseGate: () =>
    Promise.resolve([
      { personId: "p7", name: "Gaspard Démo", missing: [{ kind: "GEAR" }, { kind: "POST" }] },
    ]),
}));
vi.mock("../(inscriptions)/UrgenceSummary", () => ({ UrgenceSummary: () => null }));
vi.mock("../actions", () => ({
  addTrainingDateAction: vi.fn(),
  cancelRecordAction: m.cancelRecord,
  cancelTrainingDateAction: m.cancelDate,
  editTrainingDateAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
  recordGroupAction: m.recordGroup,
  setResultsAction: vi.fn(),
  validateTrainingAction: m.validate,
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
  cancelReason: null,
  people: [],
  archived: [],
  ...patch,
});
const back = { comesBack: true, comesBackAfterMiss: true };
const anne = {
  ...back,
  recordId: "r1",
  ref: "P-00001",
  name: "Anne Exemple",
  email: "anne@exemple.fr",
  result: "REGISTERED" as const,
};
const benoit = {
  ...back,
  recordId: "r2",
  ref: "P-00002",
  name: "Benoît Test",
  email: "benoit@exemple.fr",
  result: "PASSED" as const,
};
const chloe = {
  ...back,
  recordId: "r3",
  ref: "P-00003",
  name: "Chloé Démo",
  email: null,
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
  m.entryCandidates.mockResolvedValue({ people: [], limitReached: true });
  screenIs(false);
  // jsdom does not lay anything out.
  Element.prototype.scrollIntoView = vi.fn();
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
    expect(
      shown.getByRole("button", { name: "Remettre les inscrits dans À inscrire" }),
    ).toBeInTheDocument();
    expect(shown.queryByRole("button", { name: /^Retirer|^Cette date/ })).toBeNull();
    expect(shown.queryByRole("heading", { name: "Inscrire une personne" })).toBeNull();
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
    expect(
      shown.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent),
    ).toEqual(["Valider PSE, Anne Exemple", "Valider PSE, Chloé Démo", "Copier les e-mails"]);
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

  it("a counter lets go of the chosen date, and a date keeps the counter", async () => {
    three();
    await show({ voir: "a-venir", date: "sess1" });
    expect(list("Dates à venir").getByRole("link")).toHaveAttribute(
      "href",
      "/formations?voir=a-venir&date=sess2",
    );
    expect(detail(/^PSE/)).toBeDefined();
    const cards = within(screen.getByRole("navigation", { name: "Choisir quoi afficher" }));
    expect(
      cards
        .getAllByRole("link")
        .slice(0, 2)
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/formations?voir=resultats", "/formations"]);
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

describe("the actions beside the list", () => {
  const coming = date({
    startDate: day("2027-01-12"),
    people: [anne, { ...chloe, result: "REGISTERED" }],
  });
  const over = date({ sessionId: "sess0", people: [anne] });
  const later = date({
    sessionId: "sess9",
    code: "PSC",
    startDate: day("2026-12-20"),
    people: [benoit, chloe],
  });
  const entry = (id: string, firstName: string, ref: string) => ({
    ...{ id, ref, firstName },
    lastName: "Démo",
    status: "ACTIVE",
  });
  const lists = (patch: Partial<Record<"toEnter" | "upcoming" | "past", TrainingDateRow[]>>) => {
    m.trainingDates.mockResolvedValue({ toEnter: [], upcoming: [], past: [], ...patch });
  };
  const page = async (query: Record<string, string> = {}) => (
    <>{await Page({ searchParams: Promise.resolve(query) })}</>
  );
  const pse = () => detail(/^PSE/);
  const need = (personId: string, name: string, rest = {}) => ({
    ...{ personId, name, ref: `P-${personId}`, wishId: null },
    reasons: [{ kind: "PSE_READY" }],
    ...rest,
  });
  beforeEach(() => {
    lists({ upcoming: [coming] });
    m.entryCandidates.mockResolvedValue({
      people: [
        entry("p5", "Élise", "P-00005"),
        entry("p6", "Félix", "P-00006"),
        entry("p7", "Gaspard", "P-00007"),
        entry("p1", "Anne", "P-00001"),
      ],
      limitReached: false,
    });
    m.loadTrainingNeeds.mockResolvedValue([
      {
        ...{ referenceId: "t1", code: "PSE", label: "Premiers secours en équipe" },
        people: [
          need("p5", "Élise Démo"),
          need("p7", "Gaspard Démo", { blocked: [{ kind: "GEAR" }] }),
        ],
      },
      { referenceId: "t2", code: "PSC", label: "PSC", people: [need("p6", "Félix Démo")] },
    ]);
    const done = { ok: true, data: null };
    m.cancelRecord.mockResolvedValue(done);
    m.validate.mockResolvedValue(done);
    m.cancelDate.mockResolvedValue({ ok: true, data: { people: 2, pseToCheck: 0 } });
    m.recordGroup.mockResolvedValue({
      ok: true,
      data: { saved: true, recordIds: ["r9"], warnings: [], urgence: null },
    });
  });

  it("a date to come: remove, copy, register those who wait, cancel; no result yet", async () => {
    const { container } = await show();
    expect(
      pse()
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent),
    ).toEqual([
      "Retirer Anne Exemple",
      "Retirer Chloé Démo",
      "Copier les e-mails",
      "Inscrire Élise Démo",
      "Cette date est annulée",
    ]);
    expect(pse().getByText("1 personne sans e-mail.")).toBeInTheDocument();
    expect(pse().getByRole("heading", { name: "Inscrire une personne" })).toBeInTheDocument();
    const line = (name: string) => pse().getByText(name).closest("li");
    expect(line("Élise Démo")).toHaveTextContent("Parcours terminé");
    expect(line("Gaspard Démo")).toHaveTextContent(/Terrain à finir/);
    expect(pse().queryByText("Félix Démo")).toBeNull();
    // No result in bulk before the day, on its page either.
    expect(pse().getByText("Pour changer le jour ou le lieu.")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bplaces?\b|session|[·→]/i);
  });

  it("« Retirer » asks for a reason, says it is done, and the focus stays on the date", async () => {
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Retirer Anne Exemple" }));
    const dialog = within(screen.getByRole("dialog", { name: "Retirer une personne" }));
    expect(dialog.getByText("PSE du 12/01/2027, Anne Exemple")).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText(/Motif/), "Empêchée");
    await userEvent.click(dialog.getByRole("button", { name: "Retirer une personne" }));
    expect(m.cancelRecord).toHaveBeenCalledWith({
      id: "r1",
      reason: "Empêchée",
      seenResult: "REGISTERED",
      seenDate: "2027-01-12",
    });
    await waitFor(() => {
      expect(screen.getByRole("region", { name: /^PSE/ })).toHaveFocus();
    });
    expect(pse().getByText("Inscription retirée pour Anne Exemple.")).toBeInTheDocument();
  });

  it("« Retirer » refused, she moved meanwhile: « Recharger », and the reason stays", async () => {
    m.cancelRecord.mockResolvedValue({
      ok: false,
      error: "La date de Anne E. a changé. Recharge la page.",
    });
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Retirer Anne Exemple" }));
    await userEvent.type(screen.getByLabelText(/Motif/), "Empêchée");
    await userEvent.click(screen.getByRole("button", { name: "Retirer une personne" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/a changé/);
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByText(/La page est à jour/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Motif/)).toHaveValue("Empêchée");
  });

  it("the archived people a date holds are told, and counted when it is cancelled", async () => {
    const zoe = { name: "Zoé Usage", result: "REGISTERED" as const };
    lists({ upcoming: [{ ...coming, archived: [zoe] }] });
    const view = render(await page());
    expect(
      pse().getByText("Aussi sur cette date, fiche archivée : Zoé Usage."),
    ).toBeInTheDocument();
    await userEvent.click(pse().getByRole("button", { name: "Cette date est annulée" }));
    expect(
      screen.getByText(
        "2 inscrits sur 3 reviennent dans À inscrire. Pas dans la liste ensuite : Zoé Usage.",
      ),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    // Alone, she is not « nobody »; with a result, the date cannot be cancelled.
    lists({ upcoming: [{ ...coming, people: [], archived: [zoe] }] });
    view.rerender(await page());
    expect(pse().queryByText("Personne n'est inscrit.")).toBeNull();
    lists({ upcoming: [{ ...coming, archived: [{ ...zoe, result: "PASSED" }] }] });
    view.rerender(await page());
    expect(pse().queryByRole("button", { name: "Cette date est annulée" })).toBeNull();
    expect(pse().getByText(/^Un résultat est déjà saisi/)).toBeInTheDocument();
  });

  it("the search shows the usage name, and finds her by both", async () => {
    m.entryCandidates.mockResolvedValue({
      people: [{ ...entry("p8", "Zoé", "P-00008"), lastName: "Naissance", usageName: "Usage" }],
      limitReached: false,
    });
    await show({ date: "sess1" });
    for (const text of ["usage", "naissance"]) {
      await userEvent.clear(pse().getByRole("searchbox"));
      await userEvent.type(pse().getByRole("searchbox"), text);
      expect(pse().getByRole("button", { name: "Inscrire Zoé Usage" })).toBeInTheDocument();
    }
  });

  it("« Inscrire » sends the day seen, and says it is done", async () => {
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Inscrire Élise Démo" }));
    expect(m.recordGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "t1",
        result: "REGISTERED",
        personIds: ["p5"],
        sessionId: "sess1",
        seenDate: "2027-01-12",
        date: "",
      }),
    );
    const said = await pse().findByText("Inscription enregistrée pour Élise Démo.");
    expect(said).toHaveFocus();
  });

  it("a warning is shown under her name, then accepted", async () => {
    m.recordGroup.mockResolvedValueOnce({
      ok: true,
      data: {
        ...{ saved: false, recordIds: [], warningsKey: "k1" },
        warnings: [{ code: "X", personId: "p5", message: "Déjà valide." }],
      },
    });
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Inscrire Élise Démo" }));
    const box = within(await pse().findByTestId("warnings"));
    expect(box.getByText("Déjà valide.")).toBeInTheDocument();
    await userEvent.click(box.getByRole("button", { name: "Enregistrer quand même" }));
    expect(m.recordGroup).toHaveBeenLastCalledWith(
      expect.objectContaining({ personIds: ["p5"], acceptedWarnings: "k1" }),
    );
    expect(await pse().findByText(/^Inscription enregistrée/)).toBeInTheDocument();
  });

  it("a refusal says why, and nothing moves", async () => {
    m.recordGroup.mockResolvedValue({
      ok: false,
      error: "La date a changé entre-temps : recharge la page.",
    });
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Inscrire Élise Démo" }));
    expect(await pse().findByRole("alert")).toHaveTextContent(/a changé entre-temps/);
    expect(pse().getByRole("button", { name: "Recharger" })).toBeInTheDocument();
    expect(pse().getByRole("button", { name: "Inscrire Élise Démo" })).toBeInTheDocument();
  });

  it("the search finds anybody, says who is there or not ready, and who is nobody", async () => {
    await show({ date: "sess1" });
    const search = pse().getByRole("searchbox", { name: "Chercher un nom" });
    await userEvent.type(search, "felix");
    expect(pse().getByRole("button", { name: "Inscrire Félix Démo" })).toBeInTheDocument();
    expect(pse().queryByRole("button", { name: "Inscrire Élise Démo" })).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, "anne");
    expect(pse().getByText("Déjà sur cette date")).toBeInTheDocument();
    expect(pse().queryByRole("button", { name: /^Inscrire Anne/ })).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, "gaspard");
    expect(pse().getByText(/Terrain à finir/)).toBeInTheDocument();
    expect(pse().queryByRole("button", { name: /^Inscrire Gaspard/ })).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, "zzz");
    expect(pse().getByText("Personne à ce nom.")).toBeInTheDocument();
  });

  it("« Cette date est annulée » says who goes back, asks for a reason, then says it", async () => {
    await show({ date: "sess1" });
    await userEvent.click(pse().getByRole("button", { name: "Cette date est annulée" }));
    const dialog = within(screen.getByRole("dialog", { name: "Annuler cette date" }));
    expect(dialog.getByText("Les 2 inscrits reviennent dans À inscrire.")).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText(/Motif/), "Salle fermée");
    await userEvent.click(dialog.getByRole("button", { name: "Annuler cette date" }));
    expect(m.cancelDate).toHaveBeenCalledWith({ id: "sess1", reason: "Salle fermée" });
    expect(await pse().findByText("La date est annulée.")).toBeInTheDocument();
  });

  it.each([
    ["PASSED", "Un résultat est déjà saisi. Cette date ne peut plus être annulée."],
    ["TO_CONFIRM", "Un résultat est à confirmer. Saisis-le avant d'annuler cette date."],
  ] as const)("with a %s line the date cannot be cancelled, and says why", async (result, why) => {
    lists({ toEnter: [date({ people: [anne, { ...chloe, result }] })] });
    await show();
    expect(pse().getByText(why)).toBeInTheDocument();
    expect(pse().queryByRole("button", { name: "Cette date est annulée" })).toBeNull();
  });

  it("a past date asks for the results: it proposes nobody without a search", async () => {
    lists({ toEnter: [over] });
    await show();
    expect(pse().getByRole("button", { name: /^Valider/ })).toBeInTheDocument();
    expect(pse().queryByRole("button", { name: /^(Retirer|Inscrire)/ })).toBeNull();
    await userEvent.type(pse().getByRole("searchbox"), "elise");
    expect(pse().getByRole("button", { name: "Inscrire Élise Démo" })).toBeInTheDocument();
  });

  it("an imported day without a page registers by its day", async () => {
    lists({ upcoming: [{ ...coming, sessionId: null }] });
    await show();
    await userEvent.click(pse().getByRole("button", { name: "Inscrire Élise Démo" }));
    expect(m.recordGroup).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: null, seenDate: null, date: "2027-01-12" }),
    );
    expect(pse().queryByRole("button", { name: "Cette date est annulée" })).toBeNull();
  });

  /** « Absence » for Anne, on the date shown. */
  const enterLast = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Valider PSE, Anne Exemple" }));
    await userEvent.click(screen.getByText("Absence"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(m.validate).toHaveBeenCalled();
  };
  const done = { ...over, people: [{ ...anne, result: "ABSENT" as const }] };
  const SAVED = "Résultat enregistré pour Anne Exemple.";

  it.each<Record<string, string>>([{}, { voir: "resultats" }])(
    "nothing chosen (%j): acting on the first date keeps it, with the message",
    async (query) => {
      lists({ toEnter: [over, later] });
      const view = render(await page(query));
      await userEvent.click(screen.getByRole("button", { name: "Valider PSE, Anne Exemple" }));
      const kept = new URLSearchParams({ ...query, date: "sess0" }).toString();
      expect(m.replace).toHaveBeenCalledWith(`/formations?${kept}`, { scroll: false });
      view.rerender(await page({ ...query, date: "sess0" }));
      await userEvent.click(screen.getByText("Absence"));
      await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      lists({ toEnter: [later], past: [done] });
      view.rerender(await page({ ...query, date: "sess0" }));
      expect(await pse().findByText(SAVED)).toBeInTheDocument();
      expect(pse().getByText("Anne Exemple").closest("li")).toHaveTextContent("Absence");
      await waitFor(() => {
        expect(screen.getByRole("region", { name: /^PSE/ })).toHaveFocus();
      });
      // Another date: the message was about the other one.
      view.rerender(await page({ date: "sess9" }));
      expect(screen.queryByText(SAVED)).toBeNull();
    },
  );

  it("an imported day that gets its page with its result keeps its message", async () => {
    const imported = { ...over, sessionId: null };
    lists({ toEnter: [imported, later] });
    screenIs(true);
    const query = { voir: "resultats", date: "t1_2026-12-12" };
    const view = render(await page(query));
    await enterLast();
    lists({ toEnter: [later], past: [done] });
    view.rerender(await page(query));
    expect(within(screen.getByRole("dialog")).getByText(SAVED)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(list("Résultats à saisir").getByRole("link", { name: /^PSC/ })).toHaveFocus();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      screenIs(true);
    });
    const close = () => userEvent.click(screen.getByRole("button", { name: "Fermer" }));
    const title = (name = "Résultats à saisir") => screen.getByRole("heading", { name });
    const query = { voir: "resultats", date: "sess0" };

    it("the window stays with the message; closed, the next row has the focus", async () => {
      lists({ toEnter: [over, later] });
      const view = render(await page(query));
      await enterLast();
      lists({ toEnter: [later], past: [done] });
      view.rerender(await page(query));
      expect(within(screen.getByRole("dialog")).getByText(SAVED)).toBeInTheDocument();
      await close();
      expect(list("Résultats à saisir").getByRole("link", { name: /^PSC/ })).toHaveFocus();
    });

    it("no row after it: the title of the list", async () => {
      lists({ toEnter: [later, over] });
      const view = render(await page(query));
      await enterLast();
      lists({ toEnter: [later], past: [done] });
      view.rerender(await page(query));
      await close();
      expect(title()).toHaveFocus();
    });

    it("the row leaves after the window is closed: the next one", async () => {
      lists({ toEnter: [over, later] });
      const view = render(await page(query));
      await enterLast();
      await close();
      expect(list("Résultats à saisir").getByRole("link", { name: /^PSE/ })).toHaveFocus();
      lists({ toEnter: [later], past: [done] });
      view.rerender(await page({ voir: "resultats" }));
      expect(list("Résultats à saisir").getByRole("link", { name: /^PSC/ })).toHaveFocus();
    });

    it("« Date introuvable » closes towards the title", async () => {
      lists({ toEnter: [later] });
      await show({ date: "autre" });
      await close();
      expect(title("Toutes les dates")).toHaveFocus();
    });
  });

  it("on a computer, the panel that goes away gives the focus to the list", async () => {
    lists({ toEnter: [over] });
    const view = render(await page({ voir: "resultats" }));
    act(() => {
      screen.getByRole("region", { name: /^PSE/ }).focus();
    });
    lists({});
    view.rerender(await page({ voir: "resultats" }));
    expect(screen.getByRole("heading", { name: "Résultats à saisir" })).toHaveFocus();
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

  it("« Annuler » a line shows its day, and sends what the page shows", async () => {
    m.cancelRecord.mockResolvedValue({ ok: true, data: null });
    await open({ lines: [line("r1", "Anne", "PASSED")] });
    await userEvent.click(
      screen.getByRole("button", { name: "Annuler la ligne PSE du 12/12/2026, Anne Exemple" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("PSE du 12/12/2026, Anne Exemple");
    await userEvent.type(screen.getByLabelText(/Motif/), "Erreur");
    await userEvent.click(screen.getByRole("button", { name: "Annuler la ligne" }));
    expect(m.cancelRecord).toHaveBeenCalledWith({
      id: "r1",
      reason: "Erreur",
      seenResult: "PASSED",
      seenDate: "2026-12-12",
    });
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
