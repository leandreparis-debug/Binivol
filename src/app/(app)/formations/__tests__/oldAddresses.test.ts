import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OldFollowUpPage from "../../candidats/suivi/page";
import MatrixPage from "../(competences)/matrice/page";
import FindPage from "../(competences)/trouver/page";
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

const search = (params: Record<string, string>) => ({ searchParams: Promise.resolve(params) });

describe("the old addresses of Formations", () => {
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

describe("the old addresses of Bénévoles", () => {
  it.each([
    ["/formations/trouver", () => FindPage(search({})), "training.read", "/benevoles"],
    [
      "/formations/trouver?c1=PSE&c2=&c3=PSC&sans=ECG&q=anne",
      () => FindPage(search({ c1: "PSE", c2: "", c3: "PSC", sans: "ECG", q: "anne" })),
      "training.read",
      "/benevoles?q=anne&avec=PSE,PSC&sans=ECG",
    ],
    [
      "/formations/matrice",
      () => MatrixPage(search({})),
      "training.read",
      "/benevoles/competences?vue=tableau",
    ],
    [
      "/formations/matrice?categorie=SECOURS",
      () => MatrixPage(search({ categorie: "SECOURS" })),
      "training.read",
      "/benevoles/competences?vue=tableau&categorie=SECOURS",
    ],
    ["/candidats/suivi", () => OldFollowUpPage(search({})), "followUp.manage", "/benevoles/suivi"],
    [
      "/candidats/suivi?responsable=moi",
      () => OldFollowUpPage(search({ responsable: "moi" })),
      "followUp.manage",
      "/benevoles/suivi?responsable=moi",
    ],
  ])("%s checks the access, then leads to the new page", async (_, open, action, target) => {
    await expect(open()).rejects.toThrow("redirect");
    expect(calls).toEqual([action, target]);
  });

  it("no screen links to them any more", () => {
    const old = /["'`](\/candidats\/suivi|\/formations\/(trouver|matrice))\b/;
    const files = ["src/app", "src/components"].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
        .map((file) => path.join(dir, file)),
    );
    expect(files.filter((file) => old.test(readFileSync(file, "utf8")))).toEqual([]);
  });
});
