import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FigurePerson } from "@/server/services/peopleFigures";
import { OUTSIDE_PERIOD, UNKNOWN_LIST } from "@/server/dashboard/peopleFigures";
import FigureListPage from "../liste/page";

const { figurePeople, requirePageAccess } = vi.hoisted(() => ({
  figurePeople: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/peopleFigures", () => ({ figurePeople }));

const PEOPLE: FigurePerson[] = [
  {
    ref: "P-00001",
    name: "Test Un",
    status: "ACTIVE",
    archived: false,
    detail: "Arrivée le 03/11/2026",
  },
  {
    ref: "P-00002",
    name: "Test Deux",
    status: "LEFT",
    archived: true,
    detail: "Arrivée le 04/11/2026",
  },
];

async function show(
  raw: Record<string, string | string[]>,
  people = PEOPLE,
  title = "Arrivées, nov. 2026",
  evolution: string | null = null,
) {
  figurePeople.mockResolvedValue({ title, people, evolution });
  render(await FigureListPage({ searchParams: Promise.resolve(raw) }));
}
const back = () => screen.getByRole("link", { name: "Effectifs" }).getAttribute("href");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/chiffres/liste", () => {
  it("asks for the right, then for the people of the address", async () => {
    await show({ voir: "arrivees", periode: "annee", mois: "2026-11" });
    expect(requirePageAccess).toHaveBeenCalledWith("dashboard.dlus.read");
    expect((figurePeople.mock.calls[0] as unknown[])[2]).toEqual({
      voir: "arrivees",
      periode: "annee",
      mois: "2026-11",
      cle: null,
      evolution: null,
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Arrivées, nov. 2026");
    expect(screen.getByText("2 personnes")).toBeInTheDocument();
  });

  it("goes back to the figures with the same period, and the same trend", async () => {
    await show({ voir: "departs", periode: "precedente", cle: "mutation" });
    expect(back()).toBe("/chiffres?periode=precedente");
    document.body.replaceChildren();
    // The trend comes back checked by the service.
    await show(
      { voir: "departs", periode: "annee", evolution: "effectif" },
      PEOPLE,
      "Départs",
      "effectif",
    );
    expect((figurePeople.mock.calls.at(-1) as unknown[])[2]).toMatchObject({
      evolution: "effectif",
    });
    expect(back()).toBe("/chiffres?periode=annee&evolution=effectif");
    document.body.replaceChildren();
    await show({ voir: "evolution", periode: "annee", cle: "x", evolution: "x" });
    expect(back()).toBe("/chiffres?periode=annee");
  });

  it("each person: a link to the page, a status in words when not active, the detail", async () => {
    await show({});
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent(/^Test UnArrivée le 03\/11\/2026$/);
    expect(second).toHaveTextContent("Parti(e)");
    expect(second).toHaveTextContent("Archivée");
    expect(screen.getByRole("link", { name: "Test Un" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001",
    );
  });

  it("agrees in number, and says when nobody is there", async () => {
    await show({}, PEOPLE.slice(0, 1));
    expect(screen.getByText("1 personne")).toBeInTheDocument();
    document.body.replaceChildren();
    await show({}, []);
    expect(screen.getByText("Personne dans cette liste.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it.each([
    [UNKNOWN_LIST, "Cette adresse ne correspond à aucun chiffre."],
    [OUTSIDE_PERIOD, "Ce mois n'est pas dans la période choisie."],
  ])("%s: says why and leads back to the same figures", async (title, why) => {
    await show({ voir: "evolution", periode: "annee", cle: "x" }, [], title, "effectif");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Revenir aux chiffres" })).toHaveAttribute(
      "href",
      "/chiffres?periode=annee&evolution=effectif",
    );
    expect(screen.queryByText("Personne dans cette liste.")).toBeNull();
  });
});
