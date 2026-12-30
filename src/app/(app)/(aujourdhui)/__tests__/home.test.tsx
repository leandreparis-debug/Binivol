import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoView } from "@/server/services/todos";
import HomePage from "../page";
import { countsOf, link, todo } from "./lines";

const m = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  alertsFor: vi.fn(),
  canSeeAlerts: vi.fn(),
  myTodoLists: vi.fn(),
  todayLines: vi.fn(),
  todayCorrections: vi.fn(),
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
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/alerts/load", () => ({
  alertsFor: m.alertsFor,
  canSeeAlerts: m.canSeeAlerts,
}));
vi.mock("@/server/services/todos", () => ({ myTodoLists: m.myTodoLists }));
vi.mock("@/server/services/today", () => ({
  todayLines: m.todayLines,
  todayCorrections: m.todayCorrections,
}));
vi.mock("../actions", () => ({}));
vi.mock("../arrivalActions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../formations/actions", () => ({}));
vi.mock("../../parcours/stagiaires/actions", () => ({}));
vi.mock("../AddTodo", () => ({ AddTodoButton: () => <button>Ajouter</button> }));

const alert = (priority: string, i: number) => ({
  code: "TRAINING_EXPIRED",
  priority,
  topic: "training",
  personId: `p${String(i)}`,
  subject: `Personne ${String(i)}`,
  message: "PSE.",
  href: "/benevoles/P-00001",
  ownerId: null,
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
const lines = [link("m1", "Réseau, garde de jour", "overdue"), todo("t1", "Trousses du poste")];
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
  m.alertsFor.mockResolvedValue([alert("HIGH", 1), alert("HIGH", 2), alert("LOW", 3)]);
  m.todayLines.mockResolvedValue({ lines, counts: countsOf(lines), context: {} });
  m.todayCorrections.mockResolvedValue({ groups: [], mine: 7, shown: 0, personName: null });
  m.myTodoLists.mockResolvedValue({
    open: [task("t1", "Trousses du poste", { dueDate: "2000-01-01" }), task("t2", "Trier")],
    done: [task("t3", "Imprimer", { completedAt: new Date() })],
    restorable: [task("t4", "Ancienne", { archivedAt: new Date() })],
  });
});

it("shows my lines, « Ajouter », and what to correct, counted by priority", async () => {
  await show();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  expect(screen.getAllByTestId("today-line")).toHaveLength(2);
  expect(card(/^À corriger/)).toHaveTextContent("7");
  const region = within(screen.getByRole("region", { name: "À corriger" }));
  expect(region.getByRole("link", { name: "Voir les 3 alertes" })).toHaveAttribute(
    "href",
    "/?voir=corriger",
  );
  const high = region.getByRole("link", { name: "Priorité haute" });
  expect(high).toHaveAttribute("href", "/?voir=corriger&priorite=HIGH");
  expect(high.closest("li")).toHaveTextContent("2");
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

it("nothing to do and nothing to correct is said in words", async () => {
  m.alertsFor.mockResolvedValue([]);
  m.todayLines.mockResolvedValue({ lines: [], counts: countsOf([]), context: {} });
  m.myTodoLists.mockResolvedValue({ open: [], done: [], restorable: [] });
  await show();
  expect(screen.getByText("Rien ne t'attend aujourd'hui")).toBeInTheDocument();
  expect(screen.queryByText(/suivi par personne/)).toBeNull();
  expect(document.querySelector("details")).toBeNull();
  const region = within(screen.getByRole("region", { name: "À corriger" }));
  expect(region.getByText("Rien pour toi en ce moment.")).toBeInTheDocument();
  expect(region.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
    "href",
    "/?voir=corriger&pour=tous",
  );
});

it("an account without a function reads what may still come", async () => {
  m.profiles = new Set();
  m.todayLines.mockResolvedValue({ lines: [], counts: countsOf([]), context: {} });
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
});

it("?voir=corriger shows the alerts in place of the lines, and a way back", async () => {
  await show({ voir: "corriger", priorite: "HIGH" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("heading", { level: 2, name: "À corriger" })).toBeInTheDocument();
  expect(card(/^À corriger/)).toHaveAttribute("aria-current", "true");
  expect(screen.getByRole("link", { name: "Personne 1" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Personne 3" })).toBeNull();
  expect(screen.queryByTestId("today-line")).toBeNull();
  expect(screen.getByRole("link", { name: "Ma liste" })).toHaveAttribute("href", "/");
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
