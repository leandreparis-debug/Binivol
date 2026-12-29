import { beforeEach, describe, expect, it, vi } from "vitest";
import OldPage from "../../candidats/page";
import OldFollowUpPage from "../../candidats/suivi/page";
import ParcoursPage from "../page";

const calls = vi.hoisted((): string[] => []);
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    calls.push(url);
    throw new Error("redirect");
  },
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: (action: string) => {
    calls.push(action);
    return Promise.resolve({});
  },
}));

beforeEach(() => {
  calls.length = 0;
});

const search = (params: Record<string, string | string[]>) => ({
  searchParams: Promise.resolve(params),
});
const NEW = "/parcours/candidats";

describe("/candidats, the old address", () => {
  it.each([
    [{}, NEW],
    [
      {
        responsable: "tous",
        retard: "1",
        source: "Forum & salon",
        abandons: "1",
        gaia: "1",
        etape: "FILE",
      },
      `${NEW}?responsable=tous&retard=1&source=Forum+%26+salon&abandons=1&gaia=1&etape=FILE`,
    ],
    [{ autre: ["a", "b"] }, `${NEW}?autre=a&autre=b`],
  ])("keeps every parameter: %j", async (params, target) => {
    await expect(OldPage(search(params))).rejects.toThrow("redirect");
    expect(calls).toEqual(["candidacy.manage", target]);
  });

  it.each([
    [{ relance: "1" }, `${NEW}?retard=1`],
    [{ relance: "1", retard: "1" }, `${NEW}?retard=1`],
    [
      { responsable: "moi", relance: "1", source: "Forum" },
      `${NEW}?responsable=moi&source=Forum&retard=1`,
    ],
  ])("relance=1 becomes the late filter: %j", async (params, target) => {
    await expect(OldPage(search(params))).rejects.toThrow("redirect");
    expect(calls).toEqual(["candidacy.manage", target]);
  });

  it("suivi still goes to Bénévoles", async () => {
    await expect(OldFollowUpPage(search({ responsable: "moi" }))).rejects.toThrow("redirect");
    expect(calls).toEqual(["followUp.manage", "/benevoles/suivi?responsable=moi"]);
  });
});

it("/parcours opens the candidates", async () => {
  await expect(ParcoursPage()).rejects.toThrow("redirect");
  expect(calls).toEqual(["candidacy.manage", NEW]);
});
