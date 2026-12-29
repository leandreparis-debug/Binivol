import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/policy/types";
import FiguresPage from "../page";

const { dashboardFor, dlusDashboard, requirePageAccess } = vi.hoisted(() => ({
  dashboardFor: vi.fn(),
  dlusDashboard: vi.fn(),
  requirePageAccess: vi.fn(),
}));

vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/dashboard", () => ({ dashboardFor }));
vi.mock("@/server/services/dlusDashboard", () => ({ dlusDashboard }));
vi.mock("../Strength", () => ({ Strength: () => <p>Tableau DLUS</p> }));

const actor = (...profiles: string[]) =>
  ({ userId: "u1", name: "Alex Démo", profiles: new Set(profiles) }) as unknown as Actor;

const show = async (query: Record<string, string | string[]> = {}) =>
  render(await FiguresPage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.clearAllMocks();
  dashboardFor.mockResolvedValue([]);
  dlusDashboard.mockResolvedValue({});
});

describe("/chiffres", () => {
  it("shows the DLUS dashboard to an account without any function nor block", async () => {
    requirePageAccess.mockResolvedValue(actor());
    await show();

    expect(requirePageAccess).toHaveBeenCalledWith("dashboard.dlus.read");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Chiffres");
    expect(screen.getByText("Tableau DLUS")).toBeInTheDocument();
    expect(screen.queryByText("Aucun chiffre à afficher")).toBeNull();
  });

  it.each([
    [{ periode: "annee" }, "annee"],
    [{ periode: "n'importe quoi" }, "12mois"],
    [{ periode: ["annee", "precedente"] }, "annee"],
    [{}, "12mois"],
  ])("reads the period of %j as %s", async (query, period) => {
    requirePageAccess.mockResolvedValue(actor("TOPAZE"));
    await show(query);

    expect(screen.getByText("Tableau DLUS")).toBeInTheDocument();
    expect(screen.queryByText("Aucun chiffre à afficher")).toBeNull();
    expect(dlusDashboard).toHaveBeenCalledWith(expect.anything(), expect.anything(), { period });
  });

  it("reads the choice of the trend", async () => {
    requirePageAccess.mockResolvedValue(actor());
    await show({ evolution: ["effectif", "BENURS"] });
    expect(dlusDashboard).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      period: "12mois",
      evolution: "effectif",
    });
  });
});
