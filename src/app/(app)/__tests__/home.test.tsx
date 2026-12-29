import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../page";

const { redirect, requireActor } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  requireActor: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));

const open = (query: Record<string, string | string[]>) =>
  HomePage({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  requireActor.mockResolvedValue({ userId: "u1", name: "Alex Démo", profiles: new Set() });
});

describe("/ with the period of the former dashboard", () => {
  it.each([
    ["annee", "/chiffres?periode=annee"],
    ["inconnue", "/chiffres?periode=inconnue"],
    [["annee", "precedente"], "/chiffres?periode=annee"],
    // Kept as one value: it cannot add a parameter or leave the site.
    ["a&b=//x.org", "/chiffres?periode=a%26b%3D%2F%2Fx.org"],
  ])("sends %j to %s", async (periode, url) => {
    await expect(open({ periode })).rejects.toThrow(`redirect ${url}`);
  });
});
