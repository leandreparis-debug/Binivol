import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OldTodoListPage from "../../a-faire/page";
import OldConfidedPage from "../../a-faire/confiees/page";
import OldProjectsPage from "../../a-faire/projets/page";
import OldProjectPage from "../../a-faire/projets/[id]/page";
import OldAlertsPage from "../../alertes/page";
import OldRemindersPage from "../../rappels/page";

const calls = vi.hoisted((): string[] => []);
const access = vi.hoisted(() => ({ alerts: true }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    calls.push(url);
    throw new Error("redirect");
  },
  forbidden: () => {
    calls.push("forbidden");
    throw new Error("forbidden");
  },
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: (action: string) => {
    calls.push(action);
    return Promise.resolve({ userId: "u1", profiles: new Set() });
  },
}));
vi.mock("@/server/auth/actor", () => ({
  requireActor: () => Promise.resolve({ userId: "u1", profiles: new Set() }),
}));
vi.mock("@/server/alerts/load", () => ({
  canSeeAlerts: () => {
    calls.push("alerts");
    return access.alerts;
  },
}));

beforeEach(() => {
  calls.length = 0;
  access.alerts = true;
});

type Query = Record<string, string | string[]>;
const search = (query: Query) => ({ searchParams: Promise.resolve(query) });
const project = (id: string, query: Query) =>
  OldProjectPage({ params: Promise.resolve({ id }), ...search(query) });

describe("the old addresses of Aujourd'hui check the access, then lead to the new page", () => {
  it.each([
    ["the list", () => OldTodoListPage(search({})), "todo.read", "/"],
    [
      "a stored task notification opens its panel",
      () => OldTodoListPage(search({ tache: "t1" })),
      "todo.read",
      "/?tache=t1",
    ],
    [
      "the list of one project",
      () => OldTodoListPage(search({ projet: "p1" })),
      "todo.read",
      "/projets/p1?membre=u1",
    ],
    ["confided", () => OldConfidedPage(search({})), "todo.read", "/confiees"],
    ["projects", () => OldProjectsPage(search({})), "todo.read", "/projets"],
    [
      "a project, its member and its task",
      () => project("p1", { membre: "u2", tache: "t1" }),
      "todo.read",
      "/projets/p1?membre=u2&tache=t1",
    ],
    ["the reminders", () => OldRemindersPage(), "notification.readOwn", "/"],
    ["the link of the digest opens Ma liste", () => OldAlertsPage(search({})), "alerts", "/"],
    [
      "a rule shows everything, as before",
      () => OldAlertsPage(search({ regle: "B3_DUE" })),
      "alerts",
      "/?voir=corriger&pour=tous&regle=B3_DUE",
    ],
    [
      "the rule on the erasure",
      () => OldAlertsPage(search({ regle: "ERASURE_PENDING", personne: "P-00001" })),
      "alerts",
      "/?voir=corriger&pour=tous&regle=ERASURE_PENDING&fiche=P-00001",
    ],
    [
      "a rule for me",
      () => OldAlertsPage(search({ regle: "B3_DUE", pour: "moi" })),
      "alerts",
      "/?voir=corriger&pour=moi&regle=B3_DUE",
    ],
    [
      "a person",
      () => OldAlertsPage(search({ personne: "P-00001" })),
      "alerts",
      "/?voir=corriger&pour=tous&fiche=P-00001",
    ],
    [
      "an unknown rule",
      () => OldAlertsPage(search({ regle: "inconnue" })),
      "alerts",
      "/?voir=corriger",
    ],
  ])("%s", async (_, open, action, target) => {
    await expect(open()).rejects.toThrow("redirect");
    expect(calls).toEqual([action, target]);
  });

  it("without the alerts, no redirect", async () => {
    access.alerts = false;
    await expect(OldAlertsPage(search({}))).rejects.toThrow("forbidden");
    expect(calls).toEqual(["alerts", "forbidden"]);
  });

  it("no screen links to them any more", () => {
    const old = /["'`]\/(a-faire|rappels|alertes)\b/;
    const files = ["src/app", "src/components"].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
        .map((file) => path.join(dir, file)),
    );
    expect(files.filter((file) => old.test(readFileSync(file, "utf8")))).toEqual([]);
  });
});
