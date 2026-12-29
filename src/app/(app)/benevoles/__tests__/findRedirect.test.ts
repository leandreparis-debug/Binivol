import { expect, it, vi } from "vitest";
import FindPage from "../../formations/(competences)/trouver/page";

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

it("/formations/trouver checks the access, then opens the directory with the same skills", async () => {
  const searchParams = Promise.resolve({ c1: "PSE", c2: "", c3: "PSC", sans: "ECG", q: "anne" });
  await expect(FindPage({ searchParams })).rejects.toThrow("redirect");
  expect(calls).toEqual(["training.read", "/benevoles?q=anne&avec=PSE,PSC&sans=ECG"]);
});
