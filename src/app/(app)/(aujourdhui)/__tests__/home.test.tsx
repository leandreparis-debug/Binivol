import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoView } from "@/server/services/todos";
import HomePage from "../page";
import { countsOf, link, todo } from "./lines";

const m = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  canSeeAlerts: vi.fn(),
  myTodoLists: vi.fn(),
  todayLines: vi.fn(),
  todayCorrections: vi.fn(),
  comingUp: vi.fn(),
  profiles: new Set<string>(),
}));

vi.mock("next/navigation", () => ({
  redirect: m.redirect,
  forbidden: () => {
    throw new Error("forbidden");
  },
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () =>
    Promise.resolve({ userId: "u1", name: "Alex Démo", profiles: m.profiles }),
}));
vi.mock("@/server/auth/actor", () => ({
  requireActor: () => Promise.resolve({ userId: "u1", name: "Alex Démo", profiles: m.profiles }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/alerts/load", () => ({ canSeeAlerts: m.canSeeAlerts }));
vi.mock("@/server/services/todos", () => ({ myTodoLists: m.myTodoLists }));
vi.mock("@/server/services/today", () => ({
  todayLines: m.todayLines,
  todayCorrections: m.todayCorrections,
  comingUp: m.comingUp,
}));
vi.mock("../actions", () => ({}));
vi.mock("../arrivalActions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../formations/actions", () => ({}));
vi.mock("../../parcours/stagiaires/actions", () => ({}));
vi.mock("../AddTodo", () => ({ AddTodoButton: () => <button>Ajouter</button> }));

const row = (i: number) => ({
  key: `r${String(i)}`,
  code: "TRAINING_EXPIRED",
  priority: "HIGH",
  personId: `p${String(i)}`,
  referenceId: null,
  ownerId: null,
  subject: `Personne ${String(i)}`,
  message: "PSE.",
  href: "/benevoles/P-00001",
  action: { type: "link", label: "Inscrire", href: "/benevoles/P-00001" },
});
const corrections = (count: number) => ({
  groups:
    count > 0
      ? [
          {
            code: "TRAINING_EXPIRED",
            label: "Formation expirée",
            priority: "HIGH",
            rows: Array.from({ length: count }, (_, i) => row(i + 1)),
          },
        ]
      : [],
  mine: count,
  shown: count,
  personName: null,
  rules: [],
});
const lines = [link("m1", "Réseau, garde de jour", "overdue"), todo("t1", "Trousses du poste")];
const day = (found: typeof lines) => ({
  lines: found,
  counts: countsOf(found),
  context: { kept: true },
});
const task = (id: string, title: string, over: Partial<TodoView> = {}): TodoView => ({
  id,
  title,
  note: null,
  dueDate: null,
  completedAt: null,
  completedBy: null,
  archivedAt: null,
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  owner: { id: "u1", name: "Alex Démo" },
  project: null,
  person: null,
  assignees: [{ id: "u1", name: "Alex Démo", assignedByName: null }],
  mine: { assignedByName: null, position: 0 },
  commentCount: 0,
  canManage: true,
  ...over,
});
const show = async (query: Record<string, string | string[]> = {}) =>
  render(await HomePage({ searchParams: Promise.resolve(query) }));
const card = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: "Choisir quoi afficher" })).getByRole("link", {
    name,
  });
const fold = (name: RegExp) => screen.getByText(name, { selector: "summary" }).closest("details");

beforeEach(() => {
  vi.clearAllMocks();
  m.profiles = new Set(["TOPAZE"]);
  m.canSeeAlerts.mockReturnValue(true);
  m.todayLines.mockResolvedValue(day(lines));
  m.todayCorrections.mockResolvedValue(corrections(3));
  m.comingUp.mockResolvedValue([]);
  m.myTodoLists.mockResolvedValue({
    open: [task("t1", "Trousses du poste", { dueDate: "2000-01-01" }), task("t2", "Trier")],
    done: [task("t3", "Imprimer", { completedAt: new Date() })],
    restorable: [task("t4", "Ancienne", { archivedAt: new Date() })],
  });
});

it("shows my lines, « Ajouter », what to correct by group, and what is coming", async () => {
  await show();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  expect(screen.getAllByTestId("today-line")).toHaveLength(2);
  const block = within(screen.getByRole("region", { name: "À corriger" }));
  expect(block.getByText("Formation expirée").closest("details")).not.toHaveAttribute("open");
  expect(block.getByRole("link", { name: "Filtrer ou tout voir" })).toHaveAttribute(
    "href",
    "/?voir=corriger",
  );
  expect(screen.getByRole("region", { name: "À venir" })).toBeInTheDocument();
});

it("computes the lines and the corrections once: the card and the list say the same number", async () => {
  await show();
  expect(m.todayLines).toHaveBeenCalledTimes(1);
  expect(m.todayCorrections).toHaveBeenCalledTimes(1);
  expect(m.todayCorrections.mock.lastCall?.[2]).toBe(lines);
  expect(m.todayCorrections.mock.lastCall?.[5]).toEqual({ kept: true });
  expect(m.comingUp.mock.lastCall?.[3]).toEqual({ kept: true });
  expect(card(/^À corriger/)).toHaveTextContent("3");
  expect(screen.getByText("3 choses à corriger")).toBeInTheDocument();
});

it("reads the lines, then « À corriger », « À venir », and the folded blocks last", async () => {
  await show();
  const [toDo, correct, coming] = ["À faire", "À corriger", "À venir"].map((name) =>
    screen.getByRole("region", { name }),
  );
  const order = [toDo, correct, coming, fold(/^Plus tard et sans date/)];
  order.slice(1).forEach((block, i) => {
    expect(order[i]?.compareDocumentPosition(block as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

it("folds what has no day soon, what is done and what was deleted; a task shows once", async () => {
  await show();
  const later = fold(/^Plus tard et sans date/);
  expect(later).not.toHaveAttribute("open");
  expect(later).toHaveTextContent("Trier");
  expect(later).not.toHaveTextContent("Trousses du poste");
  expect(fold(/^Terminées/)).toHaveTextContent("Imprimer");
  expect(document.body).toHaveTextContent("Ancienne");
  expect(screen.getAllByText("Trousses du poste")).toHaveLength(1);
});

it("nothing to do today: said in words, and the corrections are the counter of their card", async () => {
  m.todayLines.mockResolvedValue(day([todo("t9", "Ranger", "week")]));
  m.myTodoLists.mockResolvedValue({ open: [], done: [], restorable: [] });
  await show();
  expect(screen.getByText("Rien ne t'attend aujourd'hui")).toBeInTheDocument();
  expect(screen.queryByText(/suivi par personne/)).toBeNull();
  expect(screen.getByRole("heading", { name: "Cette semaine" })).toBeInTheDocument();
  expect(document.querySelector("details")).toBeNull();
  expect(screen.queryByRole("region", { name: "À corriger" })).toBeNull();
  expect(card(/^À corriger/)).toHaveTextContent("3");
  expect(card(/^À corriger/)).toHaveAttribute("href", "/?voir=corriger");
});

it("nothing to correct is said in words, with a way to every record", async () => {
  m.todayCorrections.mockResolvedValue(corrections(0));
  await show();
  const block = within(screen.getByRole("region", { name: "À corriger" }));
  expect(block.getByText("Rien à corriger pour toi.")).toBeInTheDocument();
  expect(block.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
    "href",
    "/?voir=corriger&pour=tous",
  );
});

it("an account without a function reads what may still come", async () => {
  m.profiles = new Set();
  m.todayLines.mockResolvedValue(day([]));
  await show();
  expect(screen.getByText("Ce qui n'est suivi par personne arrive ici.")).toBeInTheDocument();
});

it("one card: its lines alone, the same counters, nothing folded", async () => {
  await show({ voir: "retard" });
  expect(screen.getAllByTestId("today-line")).toHaveLength(1);
  expect(card(/^Aujourd'hui/)).toHaveTextContent("1");
  expect(card(/^En retard/)).toHaveAttribute("aria-current", "true");
  expect(screen.queryByRole("region", { name: "À corriger" })).toBeNull();
  expect(document.querySelector("details")).toBeNull();
  expect(screen.queryByRole("region", { name: "À venir" })).toBeNull();
  expect(m.comingUp).not.toHaveBeenCalled();
});

it("?voir=corriger shows the corrections in place of the lines, and a way back", async () => {
  await show({ voir: "corriger", priorite: "HIGH" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("heading", { level: 2, name: "À corriger" })).toBeInTheDocument();
  expect(card(/^À corriger/)).toHaveAttribute("aria-current", "true");
  expect(m.todayCorrections).toHaveBeenCalledTimes(1);
  expect(m.todayCorrections.mock.lastCall?.[3]).toMatchObject({ priority: "HIGH", scope: "mine" });
  expect(screen.getByText("Formation expirée", { selector: "summary *" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "À venir" })).toBeNull();
  expect(screen.queryByTestId("today-line")).toBeNull();
  expect(screen.getByRole("link", { name: "Ma liste" })).toHaveAttribute("href", "/");
});

it("the filters of the corrections do nothing on Ma liste", async () => {
  await show({ priorite: "HIGH", pour: "tous" });
  expect(m.todayCorrections.mock.lastCall?.[3]).toMatchObject({ priority: null, scope: "mine" });
});

it("an account without the alerts sees its lines alone", async () => {
  m.canSeeAlerts.mockReturnValue(false);
  await show();
  expect(screen.getAllByTestId("today-line")).toHaveLength(2);
  expect(screen.queryByRole("region", { name: "À corriger" })).toBeNull();
  expect(screen.queryByRole("link", { name: /^À corriger/ })).toBeNull();
  expect(m.todayCorrections).not.toHaveBeenCalled();
  await expect(show({ voir: "corriger" })).rejects.toThrow("forbidden");
});

describe("/ with the period of the former dashboard", () => {
  it.each([
    ["annee", "/chiffres?periode=annee"],
    ["inconnue", "/chiffres?periode=inconnue"],
    [["annee", "precedente"], "/chiffres?periode=annee"],
  ])("sends %j to %s", async (periode, url) => {
    await expect(show({ periode })).rejects.toThrow(`redirect ${url}`);
  });
});

it("the card « À corriger » speaks as its list: things, not records", async () => {
  await show();
  expect(card(/^À corriger/)).toHaveTextContent(/3\s*choses à corriger/);
  expect(screen.getByText("3 choses à corriger")).toBeInTheDocument();
  m.todayCorrections.mockResolvedValue(corrections(1));
  cleanup();
  await show();
  expect(card(/^À corriger/)).toHaveTextContent(/1\s*chose à corriger/);
});
