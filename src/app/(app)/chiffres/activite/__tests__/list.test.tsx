import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityList } from "@/server/services/activityFigures";
import ActivityListPage from "../liste/page";

const { activityList, requirePageAccess } = vi.hoisted(() => ({
  activityList: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock(import("@/server/services/activityFigures"), async (load) => ({
  ...(await load()),
  activityList,
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const mission = { id: "m1", type: "POSTE", name: "Poste fictif", date: day("2026-11-05") } as const;
const MISSIONS: ActivityList = {
  kind: "missions",
  person: null,
  rows: [
    { ...mission, people: 4, minutes: 1920 },
    { ...mission, id: "m2", people: 1, minutes: 90 },
  ],
};
const PEOPLE: ActivityList = {
  kind: "people",
  early: false,
  rows: [
    {
      ref: "P-00001",
      name: "Test Un",
      status: "ACTIVE",
      archived: false,
      detail: "détail un",
      types: "5 postes, 1 réseau",
    },
    {
      ref: "P-00001",
      name: "Test Un",
      status: "LEFT",
      archived: true,
      detail: "détail deux",
      types: null,
    },
  ],
};

async function show(raw: Record<string, string | string[]>, list: ActivityList) {
  activityList.mockResolvedValue(list);
  render(await ActivityListPage({ searchParams: Promise.resolve(raw) }));
}
const asked = () => (activityList.mock.calls[0] as unknown[])[2];
const title = () => screen.getByRole("heading", { level: 1 }).textContent;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/chiffres/activite/liste", () => {
  it("asks for the right, then for the list of the address", async () => {
    await show(
      { voir: "missions", periode: "annee", type: "poste", mois: "2026-11", tri: "heures" },
      MISSIONS,
    );
    expect(requirePageAccess).toHaveBeenCalledWith("mission.manage");
    expect(asked()).toEqual({
      voir: "missions",
      periode: "annee",
      type: "POSTE",
      tri: "heures",
      mois: "2026-11",
      personne: null,
      tranche: null,
    });
    expect(title()).toBe("Postes");
    expect(screen.getByText("Novembre 2026")).toBeInTheDocument();
    expect(screen.getByText("2 missions, 33 h 30")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Activité" })).toHaveAttribute(
      "href",
      "/chiffres/activite?periode=annee&type=poste&tri=heures",
    );
  });

  it("shows each mission, its type in a word, its people and hours", async () => {
    await show({}, MISSIONS);
    expect(title()).toBe("Missions");
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("Poste, jeudi 5 novembre 2026");
    expect(first).toHaveTextContent("4 présents, 32 h");
    expect(second).toHaveTextContent("1 présent, 1 h 30");
    expect(screen.getAllByRole("link", { name: "Poste fictif" })[0]).toHaveAttribute(
      "href",
      "/benevoles/missions/m1",
    );
  });

  it("names the person whose missions are listed", async () => {
    await show({ voir: "missions", personne: "P-00001" }, { ...MISSIONS, person: "Test Un" });
    expect(screen.getByText("Test Un, 12 mois glissants")).toBeInTheDocument();
    expect(screen.queryByText(/présent/)).toBeNull();
  });

  it("absences: how many by mission, no hours", async () => {
    await show(
      { voir: "absences" },
      { kind: "missions", person: null, rows: [{ ...mission, people: 2, minutes: 0 }] },
    );
    expect(title()).toBe("Absences");
    expect(screen.getAllByText("2 absents")).toHaveLength(1);
    expect(screen.getByText("2 absences")).toBeInTheDocument();
    expect(screen.queryByText(/0 min/)).toBeNull();
  });

  it("people: a link to the page, a status in words, the detail", async () => {
    await show({ voir: "personnes", tranche: "1-5" }, PEOPLE);
    expect(title()).toBe("Personnes actives : 1 à 5 missions");
    expect(screen.getByText("2 personnes")).toBeInTheDocument();
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent(/^Test Undétail un5 postes, 1 réseau$/);
    expect(second).toHaveTextContent("Parti(e)");
    expect(second).toHaveTextContent("Archivée");
    expect(screen.getAllByRole("link", { name: "Test Un" })[0]).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=activite",
    );
  });

  it("trainees are counted by presence, as in the figure", async () => {
    await show({ voir: "stagiaires", type: "reseau" }, PEOPLE);
    expect(title()).toBe("Stagiaires sur un poste");
    expect(screen.getByText("2 présences")).toBeInTheDocument();
    // This figure ignores the type: the page must not name it.
    expect(screen.queryByText(/Réseaux/)).toBeNull();
  });

  it("an empty list says so, and Sans mission says when it starts", async () => {
    await show({ voir: "sans-mission" }, { kind: "people", early: true, rows: [] });
    expect(title()).toBe("Sans mission depuis 6 mois");
    expect(screen.getByText("Personne dans cette liste.")).toBeInTheDocument();
    expect(
      screen.getByText("Ce chiffre commence 6 mois après la première mission notée."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/12 mois/)).toBeNull();
  });

  it("once it has started, an empty Sans mission list is only empty", async () => {
    await show({ voir: "sans-mission" }, { kind: "people", early: false, rows: [] });
    expect(screen.getByText("Personne dans cette liste.")).toBeInTheDocument();
    expect(screen.queryByText(/6 mois après/)).toBeNull();
  });

  it.each([
    ["tout", "/chiffres/activite?periode=annee&tri=moins"],
    ["reseau", "/chiffres/activite?periode=annee&type=reseau&tri=moins"],
    ["n'importe quoi", "/chiffres/activite?periode=annee&type=poste&tri=moins"],
  ])("goes back to the filters the user left (%s)", async (retour, href) => {
    await show({ periode: "annee", type: "poste", tri: "moins", retour }, MISSIONS);
    expect(screen.getByRole("link", { name: "Activité" })).toHaveAttribute("href", href);
  });

  it.each([["2026-13"], ["novembre"], ["2026-1"]])("ignores the month %j", async (mois) => {
    await show({ voir: "x", mois, tranche: "y" }, MISSIONS);
    expect(asked()).toMatchObject({ voir: "missions", mois: null, tranche: null });
  });
});
