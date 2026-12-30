import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DlusDashboard, Figure } from "@/server/services/dlusDashboard";
import { Strength } from "../Strength";

/** Every synthetic figure has its own address. */
const figure = (value: number, id: string): Figure => ({
  value,
  href: `/chiffres/liste?voir=${id}&periode=annee`,
});
const NOTE =
  "Estimation : les personnes en pause, suspendues ou inactives aujourd'hui ne sont pas comptées dans le passé.";

const DATA: DlusDashboard = {
  alertDays: 45,
  statuses: [
    { status: "ACTIVE", value: 42, href: "/benevoles?statut=ACTIVE" },
    { status: "PAUSED", value: 1, href: "/benevoles?statut=PAUSED" },
    { status: "SUSPENDED", value: 0, href: "/benevoles?statut=SUSPENDED" },
  ],
  indicators: [
    {
      key: "SECOURISTES",
      label: "Secouristes",
      value: 40,
      href: "/benevoles?indicateur=SECOURISTES",
      past: { ...figure(47, "il-y-a-un-an"), variation: -7, since: "29/12/2025" },
      expiring: figure(3, "expire-secouristes"),
      detail: { label: "dont PSE2", count: 12 },
    },
    {
      key: "BENURS",
      label: "Bénurs",
      value: 2,
      href: "/benevoles?indicateur=BENURS",
      past: { ...figure(2, "il-y-a-un-an-benurs"), variation: 0, since: "29/12/2025" },
      expiring: figure(1, "expire-benurs"),
      detail: null,
    },
    {
      key: "STAGIAIRES_SECOURS",
      label: "Stagiaires secours",
      value: 5,
      href: "/benevoles?indicateur=STAGIAIRES_SECOURS",
      past: null,
      expiring: null,
      detail: null,
    },
  ],
  evolution: {
    key: "SECOURISTES",
    label: "Secouristes",
    choices: [
      { key: "SECOURISTES", label: "Secouristes" },
      { key: "effectif", label: "Effectif" },
    ],
    months: [
      { month: "2026-11", label: "nov. 2026", current: false, ...figure(41, "tendance-11") },
      { month: "2026-12", label: "déc. 2026", current: true, ...figure(40, "tendance-12") },
    ],
  },
  flows: {
    period: "annee",
    months: [
      {
        month: "2026-12",
        label: "déc. 2026",
        current: true,
        arrivals: figure(2, "arrivees-12"),
        departures: figure(1, "departs-12"),
        balance: 1,
      },
    ],
    arrivals: figure(6, "arrivees"),
    departures: figure(1, "departs"),
    balance: 5,
    reasons: [{ key: "mutation", label: "Mutation", ...figure(1, "departs-mutation") }],
    byActivity: [{ key: "SECOURS", label: "Secours", ...figure(6, "arrivees-secours") }],
  },
  integration: {
    medianDays: 1,
    successRate: 75,
    done: figure(3, "integration"),
    closed: figure(4, "integration-closes"),
    funnel: [
      {
        stage: "FIRST_CONTACT",
        value: 2,
        averageDays: 12,
        href: "/parcours/candidats?responsable=tous&etape=FIRST_CONTACT",
      },
    ],
    overdue: { value: 2, href: "/parcours/candidats?responsable=tous&retard=1" },
    toCountersign: figure(1, "contresigner"),
  },
  retention: {
    cohorts: [
      {
        key: "2025-T3",
        label: "T3 2025",
        entered: figure(3, "t3"),
        retained: figure(2, "t3-restes"),
        rate: 67,
      },
      {
        key: "2025-T2",
        label: "T2 2025",
        entered: figure(0, "t2"),
        retained: figure(0, "t2-restes"),
        rate: null,
      },
    ],
    total: { entered: figure(9, "entres"), retained: figure(6, "restes"), rate: 67 },
  },
  seniority: [{ key: "moins-1", label: "< 1 an", ...figure(8, "anciennete") }],
  appointments: [{ key: "CI", label: "Chef d'intervention", ...figure(4, "nomination-ci") }],
  withoutEntryDate: figure(3, "entree-inconnue"),
};

const show = (over: Partial<DlusDashboard> = {}) =>
  render(<Strength data={{ ...DATA, ...over }} />);
const href = (name: string | RegExp) => screen.getByRole("link", { name }).getAttribute("href");
/** The data tables are folded. */
const unfold = () => {
  for (const d of document.querySelectorAll("details")) d.setAttribute("open", "");
};

/** jsdom has no `matchMedia`. */
const screenIs = (size: "phone" | "computer") => {
  vi.stubGlobal("matchMedia", () => ({
    matches: size === "phone",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
};
beforeEach(() => {
  screenIs("computer");
});

describe("Strength", () => {
  it("folds the blocks after « Arrivées et départs » on a phone only", () => {
    const folded = () =>
      ["Intégration", "Fidélisation", "Ancienneté", "Nominations"].map(
        (name) => !screen.getByText(name, { selector: "h2" }).closest("details")?.open,
      );
    const { unmount } = show();
    expect(folded()).toEqual([false, false, false, false]);
    unmount();
    screenIs("phone");
    show();
    expect(folded()).toEqual([true, true, true, true]);
    expect(screen.getByText("Arrivées et départs").closest("details")).toBeNull();
  });

  it("one highlighted figure", () => {
    const { container } = show();
    const marked = container.querySelectorAll('[data-variant="highlight"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent("Secouristes40");
  });

  it("the blocks come in the order of the page", () => {
    show();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "En bref",
      "Évolution sur 12 mois",
      "Arrivées et départs",
      "Intégration",
      "Fidélisation",
      "Ancienneté",
      "Nominations",
    ]);
  });

  it("every figure is a link with the figure in its name", () => {
    show();
    unfold();
    const list = (id: string) => `/chiffres/liste?voir=${id}&periode=annee`;
    expect(href(/^Bénévoles actifs ?42$/)).toBe("/benevoles?statut=ACTIVE");
    expect(href(/^En pause ?1$/)).toBe("/benevoles?statut=PAUSED");
    expect(href(/^Suspendus ?0$/)).toBe("/benevoles?statut=SUSPENDED");
    expect(href(/^Secouristes ?40.*−7 ?depuis un an$/)).toBe("/benevoles?indicateur=SECOURISTES");
    expect(href("40 personnes, déc. 2026")).toBe(list("tendance-12"));
    expect(href("47 personnes il y a un an")).toBe(list("il-y-a-un-an"));
    expect(href("Arrivées 6")).toBe(list("arrivees"));
    expect(href("Départs 1")).toBe(list("departs"));
    expect(href("2 arrivées, déc. 2026")).toBe(list("arrivees-12"));
    expect(href("1 départ, déc. 2026")).toBe(list("departs-12"));
    expect(href("Mutation : 1 personne")).toBe(list("departs-mutation"));
    expect(href("Secours : 6 personnes")).toBe(list("arrivees-secours"));
    expect(href("Durée médiane 1 jour")).toBe(list("integration"));
    expect(href(/^Candidatures abouties 75\s%$/)).toBe(list("integration-closes"));
    expect(href("Premier contact 12 jours en moyenne : 2 personnes")).toBe(
      "/parcours/candidats?responsable=tous&etape=FIRST_CONTACT",
    );
    expect(href("Relances en retard 2")).toBe("/parcours/candidats?responsable=tous&retard=1");
    expect(href("Dossiers à contresigner 1")).toBe(list("contresigner"));
    expect(href("3 arrivés, T3 2025")).toBe(list("t3"));
    expect(href("2 restés, T3 2025")).toBe(list("t3-restes"));
    expect(href("9 arrivés, en tout")).toBe(list("entres"));
    expect(href("6 restés, en tout")).toBe(list("restes"));
    expect(href("< 1 an : 8 personnes")).toBe(list("anciennete"));
    expect(href("Chef d'intervention : 4 personnes")).toBe(list("nomination-ci"));
  });

  it("the expiry has its own link under the card, never inside it", () => {
    const { container } = show();
    const link = screen.getByRole("link", { name: "3 expirent sous 45 jours, Secouristes" });
    expect(link).toHaveAttribute("href", "/chiffres/liste?voir=expire-secouristes&periode=annee");
    expect(link).toHaveClass("min-h-11");
    expect(screen.getByRole("link", { name: "1 expire sous 45 jours, Bénurs" })).toBeVisible();
    expect(container.querySelector("a a")).toBeNull();
  });

  it("says once that the past is an estimate, under the trend", () => {
    show();
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Évolution sur 12 mois" })).getByText(NOTE),
    ).toBeInTheDocument();
  });

  it("the detail of a card is plain text, outside its link", () => {
    show();
    expect(screen.getByText("dont PSE2 : 12").closest("a")).toBeNull();
    expect(screen.getByTestId("indicator-SECOURISTES")).not.toHaveTextContent("PSE2");
  });

  it("a month not started has no link", () => {
    const [month] = DATA.flows.months;
    if (!month) throw new Error("no month");
    const none = { value: 0, href: null } as const;
    const next = { ...month, month: "2027-01", label: "janv. 2027", current: false };
    show({
      flows: { ...DATA.flows, months: [month, { ...next, arrivals: none, departures: none }] },
    });
    unfold();
    expect(screen.getByRole("rowheader", { name: "janv. 2027" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /janv\. 2027/ })).toBeNull();
    expect(screen.getByRole("link", { name: "2 arrivées, déc. 2026" })).toBeInTheDocument();
  });

  it("a registration has no variation, an unchanged figure says so", () => {
    show();
    expect(screen.getByTestId("indicator-STAGIAIRES_SECOURS")).not.toHaveTextContent("un an");
    expect(screen.getByTestId("indicator-BENURS")).toHaveTextContent("Stable depuis un an");
  });

  it("the period stays in every link", () => {
    show({ evolution: { ...DATA.evolution, key: "effectif", label: "Effectif" } });
    const own = [...document.querySelectorAll('a[href^="/chiffres"]')].map(
      (a) => a.getAttribute("href") ?? "",
    );
    const periods = within(screen.getByRole("navigation", { name: "Période" }));
    const choices = periods.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");
    // Changing the period keeps the trend.
    expect(choices).toEqual([
      "/chiffres?periode=12mois&evolution=effectif",
      "/chiffres?periode=annee&evolution=effectif",
      "/chiffres?periode=precedente&evolution=effectif",
    ]);
    const others = own.filter((h) => !choices.includes(h) || h.includes("annee"));
    expect(others.length).toBeGreaterThan(15);
    for (const address of others) expect(address).toContain("periode=annee");
  });

  it("the trend offers its choices, one current", () => {
    show();
    const nav = within(screen.getByRole("navigation", { name: "Évolution de" }));
    expect(nav.getByRole("link", { name: "Secouristes" })).toHaveAttribute("aria-current", "true");
    const other = nav.getByRole("link", { name: "Effectif" });
    expect(other).not.toHaveAttribute("aria-current");
    expect(other).toHaveAttribute("href", "/chiffres?periode=annee&evolution=effectif");
  });

  it("Pas assez de recul when no cohort is over", () => {
    const none = { entered: figure(0, "e"), retained: figure(0, "r"), rate: null };
    show({ retention: { cohorts: [{ key: "k", label: "T3 2025", ...none }], total: none } });
    const block = within(screen.getByRole("region", { name: "Fidélisation" }));
    expect(block.getByText("Pas assez de recul.")).toBeInTheDocument();
    expect(block.queryByRole("table")).toBeNull();
  });

  it("without a closed candidacy: n. c., and no link to an empty list", () => {
    show({ integration: { ...DATA.integration, medianDays: null, successRate: null } });
    const block = within(screen.getByRole("region", { name: "Intégration" }));
    expect(block.getAllByText("n. c.")).toHaveLength(2);
    expect(block.queryByRole("link", { name: /Durée médiane|abouties/ })).toBeNull();
  });

  it.each([
    [0, null],
    [1, "1 personne sans date d'entrée ne compte pas dans le passé."],
    [3, "3 personnes sans date d'entrée ne comptent pas dans le passé."],
  ])("zero, one and several agree in number: %i without a date", (n, text) => {
    show({ withoutEntryDate: figure(n, "entree-inconnue") });
    const link = screen.queryByRole("link", { name: /sans date d'entrée/ });
    expect(link?.textContent ?? null).toBe(text);
  });

  it.each([
    [1, "1 personne sans date d'entrée n'est pas comptée, même aujourd'hui."],
    [3, "3 personnes sans date d'entrée ne sont pas comptées, même aujourd'hui."],
  ])("« Effectif » leaves %i without a date out of today too", (n, text) => {
    show({
      evolution: { ...DATA.evolution, key: "effectif", label: "Effectif" },
      withoutEntryDate: figure(n, "entree-inconnue"),
    });
    expect(screen.getByRole("link", { name: /sans date d'entrée/ }).textContent).toBe(text);
  });

  it.each([
    [0, "0 personne"],
    [1, "1 personne"],
    [2, "2 personnes"],
  ])("zero, one and several agree in number: %i in a band", (n, text) => {
    show({ seniority: [{ key: "1-3", label: "1 à 3 ans", ...figure(n, "a") }] });
    expect(screen.getByRole("link", { name: `1 à 3 ans : ${text}` })).toBeInTheDocument();
  });

  it("leads to the latest enrolments", () => {
    show();
    expect(href("Voir les dernières inscriptions en formation")).toBe(
      "/formations?inscriptions=recentes",
    );
  });
});
