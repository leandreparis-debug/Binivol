import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../page";

const { redirect, alertsFor, listMyTodos, canSeeAlerts } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  alertsFor: vi.fn(),
  listMyTodos: vi.fn(),
  canSeeAlerts: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect,
  forbidden: () => {
    throw new Error("forbidden");
  },
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () =>
    Promise.resolve({ userId: "u1", name: "Alex Démo", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/alerts/load", () => ({ alertsFor, canSeeAlerts }));
vi.mock("@/server/services/todos", () => ({
  listMyTodos,
  listRestorableTodos: () => Promise.resolve([]),
}));
vi.mock("../actions", () => ({}));
vi.mock("../AddTodo", () => ({ AddTodoButton: () => <button>Ajouter</button> }));
vi.mock("../TodoList", () => ({
  TodoList: ({ open }: { open: { title: string }[] }) => <p>{open.map((t) => t.title).join()}</p>,
}));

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
const show = async (query: Record<string, string | string[]> = {}) =>
  render(await HomePage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.clearAllMocks();
  canSeeAlerts.mockReturnValue(true);
  alertsFor.mockResolvedValue([alert("HIGH", 1), alert("HIGH", 2), alert("LOW", 3)]);
  listMyTodos.mockResolvedValue({ open: [{ title: "Trousses du poste" }], done: [] });
});

it("shows my tasks, « Ajouter », and what to correct, counted by priority", async () => {
  await show();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  expect(screen.getByText("Trousses du poste")).toBeInTheDocument();
  const card = within(screen.getByRole("region", { name: "À corriger" }));
  expect(card.getByRole("link", { name: "Voir les 3 alertes" })).toHaveAttribute(
    "href",
    "/?voir=corriger",
  );
  const high = card.getByRole("link", { name: "Priorité haute" });
  expect(high).toHaveAttribute("href", "/?voir=corriger&priorite=HIGH");
  expect(high.closest("li")).toHaveTextContent("2");
});

it("nothing to do and nothing to correct is said in words", async () => {
  alertsFor.mockResolvedValue([]);
  listMyTodos.mockResolvedValue({ open: [], done: [] });
  await show();
  expect(screen.getByText("Ta liste est vide")).toBeInTheDocument();
  const card = within(screen.getByRole("region", { name: "À corriger" }));
  expect(card.getByText("Rien pour toi en ce moment.")).toBeInTheDocument();
  expect(card.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
    "href",
    "/?voir=corriger&pour=tous",
  );
});

it("?voir=corriger shows the alerts in place of the tasks, and a way back", async () => {
  await show({ voir: "corriger", priorite: "HIGH" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("heading", { level: 2, name: "À corriger" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Personne 1" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Personne 3" })).toBeNull();
  expect(screen.queryByText("Trousses du poste")).toBeNull();
  expect(screen.getByRole("link", { name: "Ma liste" })).toHaveAttribute("href", "/");
});

it("an account without the alerts sees its tasks alone", async () => {
  canSeeAlerts.mockReturnValue(false);
  await show();
  expect(screen.getByText("Trousses du poste")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "À corriger" })).toBeNull();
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
