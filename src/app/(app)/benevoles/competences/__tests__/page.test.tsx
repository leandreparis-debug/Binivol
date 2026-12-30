import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OldMatrixPage from "@/app/(app)/formations/(competences)/matrice/page";
import Page from "../page";

const { skillsView, matrixView, requirePageAccess, redirect } = vi.hoisted(() => ({
  skillsView: vi.fn(),
  matrixView: vi.fn(),
  requirePageAccess: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(url);
  }),
}));
vi.mock("next/navigation", () => ({
  redirect,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/skills", () => ({ skillsView }));
vi.mock("@/server/services/directorySkills", () => ({
  skillNames: () => Promise.resolve({ PSE: "PSE", CHEF_PAPS: "Chef de PAPS" }),
}));
vi.mock("@/server/services/matrix", () => ({
  matrixView,
  MATRIX_CATEGORIES: ["TRONC_COMMUN", "SECOURS", "FORMATION_IS", "FORMATION_GP"],
}));
vi.mock("@/app/(app)/formations/actions", () => ({}));

const pse = {
  code: "PSE",
  label: "Premiers secours en équipe",
  kind: "TRAINING",
  valid: 1,
  expiring: 0,
  expired: 0,
  planned: 0,
};
const alix = {
  ref: "P-00001",
  name: "Alix Exemple",
  phone: null,
  email: null,
  state: "VALID",
  date: null,
};

const table = {
  category: null,
  columns: [{ id: "r1", code: "PSE", label: "Premiers secours en équipe" }],
  rows: ["ACTIVE", "SUSPENDED"].map((status) => ({
    id: status,
    ref: `P-${status}`,
    name: `Exemple ${status}`,
    status,
    canWrite: true,
    cells: [{ symbol: "✔", label: "PSE : valide", tone: "ok" }],
  })),
};

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  requirePageAccess.mockReset().mockResolvedValue({ userId: "u1", profiles: new Set() });
  skillsView.mockReset().mockResolvedValue({ skills: [pse], people: [] });
  matrixView.mockReset().mockResolvedValue(table);
});

const open = async (params: Record<string, string | string[]> = {}) =>
  render(await Page({ searchParams: Promise.resolve(params) }));

describe("Compétences, by skill", () => {
  it("is the first view, and reads the trainings", async () => {
    await open();
    expect(requirePageAccess).toHaveBeenCalledWith("training.read");
    expect(skillsView).toHaveBeenCalledWith({}, expect.anything(), null);
    expect(matrixView).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("Par compétence");
    expect(screen.getByRole("link", { name: "En tableau" })).toHaveAttribute(
      "href",
      "/benevoles/competences?vue=tableau",
    );
    expect(screen.getByText("Choisis une compétence")).toBeInTheDocument();
  });

  it("opens the people of a skill, whatever the case of its code", async () => {
    skillsView.mockResolvedValue({ skills: [pse], people: [alix] });
    await open({ competence: ["pse", "OPR"] });
    expect(skillsView).toHaveBeenCalledWith({}, expect.anything(), "PSE");
    const panel = screen.getByRole("region", { name: "PSE" });
    expect(within(panel).getByRole("link", { name: "Alix Exemple" })).toBeInTheDocument();
  });

  it("names a skill in words, in the list and above its people", async () => {
    const paps = { ...pse, code: "CHEF_PAPS", label: "Chef de PAPS (fonction)" };
    skillsView.mockResolvedValue({ skills: [paps], people: [alix] });
    await open({ competence: "CHEF_PAPS" });
    expect(screen.getByRole("region", { name: "Chef de PAPS" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Chef de PAPS/ })).toBeInTheDocument();
    expect(screen.queryByText("CHEF_PAPS")).toBeNull();
  });

  it("an unknown skill opens nothing", async () => {
    await open({ competence: "NOPE" });
    expect(screen.getByText("Choisis une compétence")).toBeInTheDocument();
  });

  it("says when nobody has any skill", async () => {
    skillsView.mockResolvedValue({ skills: [], people: [] });
    await open();
    expect(screen.getByText("Aucune compétence pour l'instant.")).toBeInTheDocument();
  });
});

describe("Compétences, as a table", () => {
  it("shows the category, its export and who is suspended", async () => {
    matrixView.mockResolvedValue({ ...table, category: "SECOURS" });
    await open({ vue: "tableau", categorie: "SECOURS" });
    expect(skillsView).not.toHaveBeenCalled();
    expect(matrixView).toHaveBeenCalledWith({}, expect.anything(), { category: "SECOURS" });
    expect(screen.getByRole("link", { name: "Exporter la vue (CSV)" })).toHaveAttribute(
      "href",
      "/api/exports/matrice?categorie=SECOURS",
    );
    const categories = screen.getByRole("navigation", { name: "Catégories de la matrice" });
    expect(within(categories).getByRole("link", { current: "page" })).toHaveAttribute(
      "href",
      "/benevoles/competences?vue=tableau&categorie=SECOURS",
    );
    const rows = within(screen.getByTestId("matrix")).getAllByRole("rowheader");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Exemple ACTIVE",
      expect.stringMatching(/^Exemple SUSPENDED\s*Suspendu$/),
    ]);
    expect(within(screen.getByTestId("matrix-mobile")).getAllByText("Suspendu")).toHaveLength(1);
  });

  it("ignores an unknown category", async () => {
    await open({ vue: "tableau", categorie: "X" });
    expect(matrixView).toHaveBeenCalledWith({}, expect.anything(), { category: null });
  });
});

it("the former address of the matrix leads to the table, after the same check", async () => {
  await expect(
    OldMatrixPage({ searchParams: Promise.resolve({ categorie: "SECOURS" }) }),
  ).rejects.toThrow("/benevoles/competences?vue=tableau&categorie=SECOURS");
  expect(requirePageAccess).toHaveBeenCalledWith("training.read");
});
