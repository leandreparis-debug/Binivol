import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { DirectoryList, type DirectoryItem } from "../DirectoryList";

const NAMES = { CHEF_PAPS: "Chef de PAPS", F_CH: "Formation chauffeur" };
const today = new Date("2026-12-29T00:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const anne: DirectoryItem = {
  id: "p1",
  ref: "P-00001",
  firstName: "Anne",
  lastName: "Adam",
  name: "Anne Adam",
  status: "ACTIVE",
  email: "anne@exemple.test",
  phone: "0639980011",
  archived: false,
  canOpen: true,
  canDo: ["PSE", "OPR"],
  lastMission: day("2026-11-05"),
  missions12: 37,
  toSettle: [],
};
const settle = (kind: DirectoryItem["toSettle"][number]["kind"], code: string | null = null) => ({
  kind,
  code,
  expiresAt: null,
  plannedOn: null as Date | null,
});

function show(items: DirectoryItem[], params: Record<string, string> = {}) {
  render(
    <DirectoryList items={items} query={parseDirectoryQuery(params)} today={today} names={NAMES} />,
  );
  const table = screen.getByRole("table", { name: "Annuaire des bénévoles" });
  const list = screen.getByRole("list", { name: "Annuaire des bénévoles" });
  return {
    row: within(within(table).getAllByRole("row")[1] ?? table),
    line: within(within(list).getAllByRole("listitem")[0] ?? list),
    table: within(table),
  };
}

describe("DirectoryList", () => {
  it("on a computer: status in words, skills, activity and contact", () => {
    const { row } = show([anne]);
    expect(row.getByRole("link", { name: "Anne Adam" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001",
    );
    expect(row.getByText("Actif")).toBeVisible();
    expect(row.getByText("PSE")).toBeVisible();
    expect(row.getByText("37 missions")).toBeVisible();
    expect(row.getByText("Dernière le 5 novembre")).toBeVisible();
    expect(row.getByRole("button", { name: "Téléphone, Anne Adam" })).toBeInTheDocument();
  });

  it("names the skills in words, never by a code with an underscore", () => {
    const { row, line } = show([{ ...anne, canDo: ["PSE", "CHEF_PAPS"] }]);
    expect(row.getByText("Chef de PAPS")).toBeVisible();
    expect(line.getByText("PSE, Chef de PAPS")).toBeInTheDocument();
  });

  it("on a phone: name, skills and what to settle; the usual status is left out", () => {
    const { line } = show([{ ...anne, toSettle: [settle("EXPIRING", "PSE")] }]);
    expect(line.getByRole("link", { name: "Anne Adam" })).toBeInTheDocument();
    expect(line.getByText("PSE, OPR")).toBeInTheDocument();
    expect(line.getByText("PSE à recycler")).toBeInTheDocument();
    expect(line.queryByText("Actif")).toBeNull();
    for (const call of line.getAllByRole("link", { name: "Appeler Anne Adam" }))
      expect(call).toHaveAttribute("href", "tel:+33639980011");
  });

  it.each([
    ["PAUSED", "En pause"],
    ["SUSPENDED", "Suspendu"],
    ["INACTIVE", "Inactif"],
    ["LEFT", "Parti(e)"],
    ["CANDIDATE", "Candidat"],
  ] as const)("%s has its word everywhere", (status, word) => {
    const { row, line } = show([{ ...anne, status, archived: true }]);
    for (const place of [row, line]) {
      expect(place.getByText(word)).toBeInTheDocument();
      expect(place.getByText("Archivée")).toBeInTheDocument();
    }
  });

  it.each([
    [0, null, ["Aucune mission"]],
    [1, day("2026-06-01"), ["1 mission", "Dernière le 1er juin"]],
    [0, day("2024-03-09"), ["Aucune mission", "Dernière le 9 mars 2024"]],
  ])("%i missions, last on %s", (missions12, lastMission, texts) => {
    const { row } = show([{ ...anne, missions12, lastMission }]);
    for (const text of texts) expect(row.getByText(text)).toBeVisible();
    if (!lastMission) expect(row.queryByText(/Dernière/)).toBeNull();
  });

  it.each([
    [settle("EXPIRED", "PSE"), "Formation PSE expirée"],
    [settle("EXPIRING", "PSE"), "PSE à recycler"],
    [settle("EXPIRED", "F_CH"), "Formation chauffeur : date dépassée"],
    [settle("EXPIRING", "F_CH"), "Formation chauffeur à recycler"],
    [settle("DUE", "FCCI"), "FCCI à faire"],
    [settle("NIVOL_MISSING"), "NIVOL manquant"],
    [settle("NIVOL_INVALID"), "NIVOL à vérifier"],
    [settle("NO_PARENTAL_AUTH"), "Autorisation parentale manquante"],
    [settle("NO_EMAIL"), "E-mail manquant"],
    [settle("NO_BIRTH_DATE"), "Date de naissance manquante"],
  ])("says what to settle in words: %o", (item, text) => {
    expect(show([{ ...anne, toSettle: [item] }]).row.getByText(text)).toBeVisible();
  });

  it("a date is taken: nothing to settle, except in « À recycler », which says it (ADR-103)", () => {
    const planned = { ...settle("EXPIRED", "PSE"), plannedOn: day("2027-01-12") };
    const people = [{ ...anne, toSettle: [planned, settle("NO_EMAIL"), settle("NO_EMAIL")] }];
    const { row } = show(people);
    expect(row.queryByText("Formation PSE expirée")).toBeNull();
    expect(row.getByText("E-mail manquant")).toBeVisible();
    expect(row.getByText("et 1 autre")).toBeVisible();
    cleanup();
    const { row: listed } = show(people, { raccourci: "recycler" });
    expect(listed.getByText("date prise le 12/01/2027")).toBeVisible();
    expect(listed.getByText("et 2 autres")).toBeVisible();
  });

  it("the first item is the one the shortcut is about", () => {
    const toSettle = [settle("NIVOL_MISSING"), settle("EXPIRING", "PSE")];
    const { row } = show([{ ...anne, toSettle }], { raccourci: "recycler" });
    expect(row.getByText("PSE à recycler")).toBeVisible();
    expect(row.getByText("et 1 autre")).toBeVisible();
  });

  it("« Fiche à corriger » shows the record before the trainings", () => {
    const toSettle = [settle("EXPIRED", "PSE"), settle("NO_EMAIL")];
    const { row } = show([{ ...anne, toSettle }], { raccourci: "corriger" });
    expect(row.getByText("E-mail manquant")).toBeVisible();
  });

  it("selects people by name, then all, and « Annuler » gives the focus back", async () => {
    const user = userEvent.setup();
    const paul = { ...anne, id: "p2", ref: "P-00002", name: "Paul Exemple", email: null };
    const { table } = show([anne, paul]);
    expect(screen.queryByRole("region", { name: "Personnes choisies" })).toBeNull();
    await user.click(table.getByRole("checkbox", { name: "Choisir Paul Exemple" }));
    const bar = () => within(screen.getByRole("region", { name: "Personnes choisies" }));
    expect(bar().getByText("1 personne choisie, 1 sans e-mail")).toBeInTheDocument();
    await user.click(table.getByRole("checkbox", { name: "Choisir toute la page" }));
    expect(bar().getByText("2 personnes choisies, 1 sans e-mail")).toBeInTheDocument();
    await user.click(bar().getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("region", { name: "Personnes choisies" })).toBeNull();
    expect(table.getByRole("checkbox", { name: "Choisir toute la page" })).toHaveFocus();
  });

  it("an empty page of an old address says so, with nothing to choose", () => {
    render(
      <DirectoryList items={[]} query={parseDirectoryQuery({})} today={today} names={NAMES} />,
    );
    expect(screen.getByText("Cette page est vide. Reviens à la première page.")).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("nothing in « Peut faire »: says so, without denying the courses she has", () => {
    const { line } = show([{ ...anne, canDo: [] }]);
    expect(line.getByText("Peut faire : rien pour l'instant")).toBeInTheDocument();
    expect(line.queryByText(/Aucune compétence/)).toBeNull();
  });
});
