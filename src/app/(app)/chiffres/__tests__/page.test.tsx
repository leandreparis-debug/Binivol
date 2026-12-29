import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/policy/types";
import FiguresPage from "../page";

const { dashboardFor, dlusDashboard, listRecentEnrolments, requireActor } = vi.hoisted(() => ({
  dashboardFor: vi.fn(),
  dlusDashboard: vi.fn(),
  listRecentEnrolments: vi.fn(),
  requireActor: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/dashboard", () => ({ dashboardFor }));
vi.mock("@/server/services/dlusDashboard", () => ({ dlusDashboard, listRecentEnrolments }));
vi.mock("../DlusDashboard", () => ({ DlusDashboard: () => <p>Tableau DLUS</p> }));

const actor = (...profiles: string[]) =>
  ({ userId: "u1", name: "Alex Démo", profiles: new Set(profiles) }) as unknown as Actor;

const show = async (query: Record<string, string | string[]> = {}) =>
  render(await FiguresPage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.clearAllMocks();
  dashboardFor.mockResolvedValue([]);
  dlusDashboard.mockResolvedValue({});
  listRecentEnrolments.mockResolvedValue([]);
});

describe("/chiffres", () => {
  it("shows the DLUS dashboard to an account without any function nor block", async () => {
    requireActor.mockResolvedValue(actor());
    await show();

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
    requireActor.mockResolvedValue(actor("TOPAZE"));
    await show(query);

    expect(screen.getByText("Tableau DLUS")).toBeInTheDocument();
    expect(screen.queryByText("Aucun chiffre à afficher")).toBeNull();
    expect(dlusDashboard).toHaveBeenCalledWith(expect.anything(), expect.anything(), { period });
  });
});
