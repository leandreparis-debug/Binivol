import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ActivityFigures, ActivityQuery, PersonRow } from "@/server/services/activityFigures";
import { tallyLines, type DoneLine } from "@/server/services/missionActivity";
import { Activity } from "../Activity";
import { parseActivityListQuery, parseActivityQuery, parseReturnType } from "../query";

/** Fictional data only. */
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const QUERY: ActivityQuery = { periode: "12mois", type: null, tri: "missions" };

const line = (missionId: string, type: DoneLine["type"], personId = "p1"): DoneLine => ({
  missionId,
  personId,
  type,
  date: day("2026-11-05"),
  minutes: 480,
  role: "VOLUNTEER",
});
const LINES = [
  line("m1", "POSTE"),
  line("m2", "POSTE"),
  line("m3", "RESEAU"),
  line("m4", "URGENCE"),
  line("m5", "AUTRE"),
];
const NONE = tallyLines([]);

const person = (n: number, data: Partial<PersonRow> = {}): PersonRow => ({
  ref: `P-0000${String(n)}`,
  name: `Test${String(n)} Fictif`,
  status: "ACTIVE",
  archived: false,
  tally: tallyLines(LINES),
  last: day("2026-11-05"),
  ...data,
});

const DATA: ActivityFigures = {
  since: day("2025-01-10"),
  cards: { POSTE: 2, RESEAU: 1, URGENCE: 1, AUTRE: 1 },
  selected: { ...tallyLines(LINES), minutes: 74_070 },
  months: [
    { month: "2025-12", label: "déc. 2025", current: false, ...NONE },
    { month: "2026-11", label: "nov. 2026", current: true, ...tallyLines(LINES) },
  ],
  people: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => person(n)),
  idle: 3,
  idleFrom: day("2025-07-10"),
  toConfirm: 2,
  spread: [
    { label: "Aucune", count: 12 },
    { label: "1 à 5", count: 8 },
    { label: "6 à 15", count: 1 },
    { label: "16 et plus", count: 0 },
  ],
  average: 4.24,
  topShare: 0.379,
  perMission: 2.5,
  absences: 1,
  trainees: 4,
};

const show = (data: Partial<ActivityFigures> = {}, query: Partial<ActivityQuery> = {}) =>
  render(<Activity data={{ ...DATA, ...data }} query={{ ...QUERY, ...query }} />);
const link = (name: string | RegExp) => screen.getByRole("link", { name });
const params = (el: HTMLElement) =>
  Object.fromEntries(new URL(el.getAttribute("href") ?? "", "http://x").searchParams);
const filters = (name: string) => within(screen.getByRole("navigation", { name }));

describe("the cards", () => {
  it.each([
    [/^Postes 2/, "poste"],
    [/^Réseaux 1/, "reseau"],
    [/^Urgences 1/, "urgence"],
    [/^Autres 1/, "autre"],
  ])("%s opens its missions of the period", (name, type) => {
    show({}, { periode: "annee" });
    expect(params(link(name))).toEqual({
      periode: "annee",
      type,
      voir: "missions",
      retour: "tout",
    });
  });

  it("a card remembers the type the user had chosen, when it is another one", () => {
    show({}, { type: "RESEAU" });
    expect(params(link(/^Postes 2/))).toMatchObject({ type: "poste", retour: "reseau" });
    expect(params(link(/^Réseaux 1/))).not.toHaveProperty("retour");
  });

  it("no link on the hours when there is nobody to rank", () => {
    show({ selected: NONE, people: [], perMission: null, topShare: null });
    expect(screen.queryByRole("link", { name: /^Heures/ })).toBeNull();
    expect(screen.getByText("Heures")).toBeInTheDocument();
  });

  it("highlights one figure, the hours, rounded, which open the ranking by hours", () => {
    const { container } = show();
    const highlighted = container.querySelectorAll("[data-variant=highlight]");
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]).toHaveTextContent(/^Heures1\s235/);
    const hours = link(/^Heures 1/);
    expect(params(hours)).toMatchObject({ tri: "heures" });
    expect(hours.getAttribute("href")).toMatch(/^\/chiffres\/activite\?.*#classement$/);
    expect(document.getElementById("classement")).not.toBeNull();
  });

  it("says that the hours are those of the type chosen", () => {
    show({}, { type: "RESEAU" });
    expect(link(/^Heures 1/)).toHaveTextContent("Réseaux seulement");
  });

  it("Sans mission opens its list, or says from when it can be read", () => {
    const { unmount } = show();
    expect(params(link(/^Sans mission 3/))).toMatchObject({ voir: "sans-mission" });
    unmount();
    show({ idle: null, idleFrom: day("2027-06-29") });
    expect(screen.queryByRole("link", { name: /Sans mission/ })).toBeNull();
    expect(screen.getByText("Trop tôt")).toBeInTheDocument();
    expect(screen.getByText("à partir du 29/06/2027")).toBeInTheDocument();
  });
});

describe("the filters", () => {
  it("changing the period keeps the type and the sort", () => {
    show({}, { type: "POSTE", tri: "heures" });
    const year = filters("Période").getByRole("link", { name: "Année civile" });
    expect(params(year)).toEqual({ periode: "annee", type: "poste", tri: "heures" });
    expect(filters("Période").getByRole("link", { current: true })).toHaveTextContent(
      "12 mois glissants",
    );
    const nets = filters("Type de mission").getByRole("link", { name: "Réseaux" });
    expect(params(nets)).toEqual({ periode: "12mois", type: "reseau", tri: "heures" });
    expect(filters("Type de mission").getByRole("link", { current: true })).toHaveTextContent(
      "Postes",
    );
    const idle = filters("Trier par").getByRole("link", { name: "Moins actifs" });
    expect(params(idle)).toEqual({ periode: "12mois", type: "poste", tri: "moins" });
  });

  it("reads the address, and anything unknown means the default", () => {
    expect(parseActivityQuery({ periode: "annee", type: "reseau", tri: "moins" })).toEqual({
      periode: "annee",
      type: "RESEAU",
      tri: "moins",
    });
    expect(parseActivityQuery({ periode: "x", type: ["y"], tri: "toString" })).toEqual(QUERY);
    expect(parseActivityQuery({})).toEqual(QUERY);
  });

  it("a repeated parameter counts once, by its first value", () => {
    expect(
      parseActivityListQuery({
        type: ["reseau", "poste"],
        personne: ["P-00001", "P-00002"],
        mois: ["2026-11", "2026-10"],
      }),
    ).toMatchObject({ type: "RESEAU", personne: "P-00001", mois: "2026-11" });
    expect(parseActivityListQuery({ mois: ["x", "2026-10"] }).mois).toBeNull();
    expect(parseReturnType({ type: "reseau", retour: ["poste", "tout"] })).toBe("POSTE");
  });
});

describe("since when", () => {
  it("warns only when the period starts before the first entry", () => {
    const { unmount } = show();
    expect(
      screen.getByText("Missions notées dans Binivole depuis le 10/01/2025."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Avant cette date/)).toBeNull();
    unmount();
    show({ since: day("2026-03-10") });
    expect(
      screen.getByText(/Avant cette date, seules celles ajoutées après coup comptent\./),
    ).toBeInTheDocument();
  });

  it("no mission at all: the way to add one, and no figure", () => {
    const { container } = show({ since: null, idle: null, idleFrom: null });
    expect(screen.getByText("Aucune mission pour l'instant.")).toBeInTheDocument();
    expect(link("Ajouter une mission")).toHaveAttribute("href", "/benevoles/missions/nouvelle");
    expect(container.querySelector("figure")).toBeNull();
    expect(container.querySelector("[data-variant]")).toBeNull();
  });
});

describe("the chart", () => {
  it("the type is told by a word and a pattern", () => {
    const { container } = show();
    const legend = [...container.querySelectorAll("[data-legend]")].map((el) => [
      el.textContent,
      el.querySelector("[data-pattern]")?.getAttribute("data-pattern"),
    ]);
    expect(legend.map(([word]) => word)).toEqual(["Postes", "Réseaux", "Urgences", "Autres"]);
    expect(new Set(legend.map(([, pattern]) => pattern)).size).toBe(4);
  });

  it("one series with its name once a type is chosen, and each month opens its list", () => {
    const { container } = show({}, { type: "POSTE" });
    expect(screen.getByRole("heading", { name: "Postes par mois" })).toBeInTheDocument();
    expect(container.querySelectorAll("[data-month] [data-pattern]")).toHaveLength(1);
    const month = container.querySelector<HTMLElement>("figure a[href*='mois=2026-11']");
    expect(month && params(month)).toEqual({
      periode: "12mois",
      type: "poste",
      voir: "missions",
      mois: "2026-11",
    });
    expect(month).toHaveTextContent(/^2 /);
  });

  it.each([
    ["POSTE", "solid"],
    ["RESEAU", "green"],
    ["URGENCE", "hatched"],
    ["AUTRE", "dotted"],
  ] as const)("%s alone keeps its own pattern", (type, pattern) => {
    const { container } = show({}, { type });
    const bars = [...container.querySelectorAll("[data-month] [data-pattern]")];
    expect(bars.map((b) => b.getAttribute("data-pattern"))).toEqual([pattern]);
  });

  it("an empty type says Aucune mission de ce type sur cette période.", () => {
    const empty = { selected: NONE, people: [], perMission: null, topShare: null };
    const { container, unmount } = show(empty, { type: "URGENCE" });
    expect(screen.getByText("Aucune mission de ce type sur cette période.")).toBeInTheDocument();
    expect(container.querySelector("figure")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    unmount();
    show(empty);
    expect(screen.getByText("Aucune mission sur cette période.")).toBeInTheDocument();
  });
});

describe("who carries the activity", () => {
  it("gives the average, the share and a list per band", () => {
    show();
    expect(screen.getByText(/En moyenne 4,2 missions par personne active\./)).toHaveTextContent(
      /Les 3 plus présents en font 38\s%\./,
    );
    expect(params(link("1 à 5 missions : 8 personnes"))).toMatchObject({
      voir: "personnes",
      tranche: "1-5",
    });
    expect(params(link("Aucune mission : 12 personnes"))).toMatchObject({ tranche: "aucune" });
    expect(link("6 à 15 missions : 1 personne")).toBeInTheDocument();
  });

  it("rounds the average before it agrees in number", () => {
    const { unmount } = show({ average: 1.96 });
    expect(screen.getByText(/En moyenne 2 missions par personne active\./)).toBeInTheDocument();
    unmount();
    show({ average: 1.94 });
    expect(screen.getByText(/En moyenne 1,9 mission par personne active\./)).toBeInTheDocument();
  });

  it("no share under 4 people", () => {
    show({ topShare: null });
    expect(screen.queryByText(/plus présents/)).toBeNull();
  });
});

describe("the other figures", () => {
  it("each one opens its list, and agrees in number", () => {
    show();
    expect(params(link(/^Bénévoles venus 8$/))).toMatchObject({ voir: "personnes" });
    expect(params(link(/^Personnes par mission 2,5$/))).toMatchObject({ voir: "missions" });
    expect(params(link(/^Absences 1$/))).toMatchObject({ voir: "absences" });
    expect(params(link(/^Stagiaires sur un poste 4$/))).toMatchObject({ voir: "stagiaires" });
  });

  it("the missions to confirm lead to the missions of the same type", () => {
    const { unmount } = show({}, { type: "POSTE" });
    expect(link("2 missions à confirmer ne comptent pas encore.")).toHaveAttribute(
      "href",
      "/benevoles/missions?type=poste",
    );
    unmount();
    const { unmount: again } = show({ toConfirm: 1 });
    expect(link("1 mission à confirmer ne compte pas encore.")).toHaveAttribute(
      "href",
      "/benevoles/missions",
    );
    again();
    show({ toConfirm: 0 });
    expect(screen.queryByText(/à confirmer/)).toBeNull();
  });
});

describe("the ranking", () => {
  const table = () => screen.getByRole("table", { name: "Activité par bénévole" });

  it("the table marks the sorted column, and links the person and her missions", () => {
    show({}, { tri: "moins" });
    const headers = within(table()).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Nom",
      "Missions",
      "Postes",
      "Réseaux",
      "Urgences",
      "Autres",
      "Heures",
      "Dernière",
    ]);
    expect(
      headers.filter((h) => h.hasAttribute("aria-sort")).map((h) => [h.textContent, h.ariaSort]),
    ).toEqual([["Dernière", "ascending"]]);
    const row = within(table()).getAllByRole("row")[1];
    if (!row) throw new Error("no row");
    expect(within(row).getByRole("link", { name: "Test1 Fictif" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=activite",
    );
    const count = within(row).getByRole("link", { name: "5 missions de Test1 Fictif" });
    expect(params(count)).toMatchObject({ voir: "missions", personne: "P-00001" });
    expect(row).toHaveTextContent(/40 h05\/11\/2026$/);
  });

  it("drops the columns by type once a type is chosen", () => {
    show({}, { type: "POSTE", tri: "heures" });
    const headers = within(table()).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["Nom", "Missions", "Heures", "Dernière"]);
    expect(headers[2]).toHaveAttribute("aria-sort", "descending");
  });

  it("the cards of a phone show the first six, then the way to everybody", () => {
    show();
    const cards = screen.getByRole("list", { name: "Activité par bénévole" });
    expect(within(cards).getAllByRole("listitem")).toHaveLength(6);
    expect(within(cards).getAllByText("5 missions, 40 h")).toHaveLength(6);
    expect(within(cards).getAllByText("Dernière le 05/11/2026")).toHaveLength(6);
    expect(params(link("Voir tout le monde"))).toMatchObject({ voir: "personnes" });
  });

  it("a phone card tells the missions by type, unless one type is chosen", () => {
    const { unmount } = show();
    const cards = () => screen.getByRole("list", { name: "Activité par bénévole" });
    expect(within(cards()).getAllByText("2 postes, 1 réseau, 1 urgence, 1 autre")).toHaveLength(6);
    unmount();
    show({}, { type: "POSTE" });
    expect(within(cards()).queryByText(/postes?,|\d postes?$/)).toBeNull();
  });

  it("no such link when everybody is there", () => {
    show({ people: DATA.people.slice(0, 6) });
    expect(screen.queryByRole("link", { name: "Voir tout le monde" })).toBeNull();
  });

  it("says in words that somebody left or is archived", () => {
    show({ people: [person(1, { status: "LEFT", archived: true }), person(2)] });
    expect(within(table()).getAllByText("Parti(e)")).toHaveLength(1);
    expect(within(table()).getAllByText("Archivée")).toHaveLength(1);
    expect(within(table()).queryByText("Actif")).toBeNull();
  });
});
