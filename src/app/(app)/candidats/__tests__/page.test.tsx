import { beforeEach, describe, expect, it, vi } from "vitest";
import Page from "../page";

const { redirect, candidacyBoard } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  candidacyBoard: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", profiles: new Set(["DIAMANT"]) }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/candidacies", () => ({ candidacyBoard }));
vi.mock("../NewCandidateDialog", () => ({ NewCandidateDialog: () => null }));

const open = (query: Record<string, string>) => Page({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  vi.clearAllMocks();
  candidacyBoard.mockResolvedValue({
    cards: [],
    stats: { byStage: {}, overdue: 0, finalizedLast12Months: 0 },
    owners: [],
    sources: [],
  });
});

describe("/candidats, overdue filter", () => {
  it.each([
    [{ relance: "1" }, "/candidats?responsable=tous&retard=1"],
    [{ responsable: "moi", relance: "1" }, "/candidats?responsable=moi&retard=1"],
    [{ responsable: "tous", relance: "1" }, "/candidats?responsable=tous&retard=1"],
  ])("sends the former address %j to %s", async (query, url) => {
    await expect(open(query)).rejects.toThrow(`redirect ${url}`);
  });

  it.each([
    [{ retard: "1" }, true],
    [{}, false],
  ])("with %j, filters: %s", async (query, overdueOnly) => {
    await open(query);
    expect(redirect).not.toHaveBeenCalled();
    expect(candidacyBoard).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ overdueOnly }),
    );
  });
});
