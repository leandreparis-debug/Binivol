import { beforeEach, describe, expect, it, vi } from "vitest";
import WaitingPage from "../(inscriptions)/attente/page";
import GroupEntryPage from "../(inscriptions)/saisie/page";
import OldSessionsPage from "../(inscriptions)/sessions/page";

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

describe("the old addresses of Formations", () => {
  const search = (params: Record<string, string>) => ({ searchParams: Promise.resolve(params) });

  it.each([
    ["/formations/sessions", () => OldSessionsPage(search({})), "/formations"],
    [
      "/formations/sessions?inscriptions=recentes",
      () => OldSessionsPage(search({ inscriptions: "recentes" })),
      "/formations?inscriptions=recentes",
    ],
    ["/formations/saisie", () => GroupEntryPage(), "/formations"],
    ["/formations/attente", () => WaitingPage(), "/formations/a-inscrire"],
  ])("%s checks the access, then leads to the new page", async (_, open, target) => {
    await expect(open()).rejects.toThrow("redirect");
    expect(calls).toEqual(["trainingSession.manage", target]);
  });
});
