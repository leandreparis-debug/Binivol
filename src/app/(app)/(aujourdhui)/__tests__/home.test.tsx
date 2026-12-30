import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "../page";

const { redirect, todayLines, todayCorrections, comingUp, listMyTodos, canSeeAlerts } = vi.hoisted(
  () => ({
    redirect: vi.fn((url: string) => {
      throw new Error(`redirect ${url}`);
    }),
    todayLines: vi.fn(),
    todayCorrections: vi.fn(),
    comingUp: vi.fn(),
    listMyTodos: vi.fn(),
    canSeeAlerts: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({
  redirect,
  forbidden: () => {
    throw new Error("forbidden");
  },
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () =>
    Promise.resolve({ userId: "u1", name: "Alex Démo", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/alerts/load", () => ({ canSeeAlerts }));
vi.mock("@/server/services/today", () => ({ todayLines, todayCorrections, comingUp }));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));
vi.mock("@/server/services/todos", () => ({
  listMyTodos,
  listRestorableTodos: () => Promise.resolve([]),
}));
vi.mock("../actions", () => ({}));
vi.mock("../AddTodo", () => ({ AddTodoButton: () => <button>Ajouter</button> }));
vi.mock("../TodoList", () => ({
  TodoList: ({ open }: { open: { title: string }[] }) => <p>{open.map((t) => t.title).join()}</p>,
}));

const row = (i: number) => ({
  key: `r${String(i)}`,
  code: "TRAINING_EXPIRED",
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
});
const day = (overdue: number, today: number) => ({
  lines: [],
  counts: { overdue, today, week: 0 },
  context: { kept: true },
});
const show = async (query: Record<string, string | string[]> = {}) =>
  render(await HomePage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.clearAllMocks();
  canSeeAlerts.mockReturnValue(true);
  todayLines.mockResolvedValue(day(1, 0));
  todayCorrections.mockResolvedValue(corrections(3));
  comingUp.mockResolvedValue([]);
  listMyTodos.mockResolvedValue({ open: [{ title: "Trousses du poste" }], done: [] });
});

it("shows my tasks, « Ajouter », what to correct by group, and what is coming", async () => {
  await show();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  expect(screen.getByText("Trousses du poste")).toBeInTheDocument();
  const block = within(screen.getByRole("region", { name: "À corriger" }));
  expect(block.getByText("3 choses à corriger")).toBeInTheDocument();
  expect(block.getByText("Formation expirée").closest("details")).not.toHaveAttribute("open");
  expect(block.getByRole("link", { name: "Filtrer ou tout voir" })).toHaveAttribute(
    "href",
    "/?voir=corriger",
  );
  expect(screen.getByRole("region", { name: "À venir" })).toBeInTheDocument();
});

it("computes the lines once, and gives them back to the two others", async () => {
  await show();
  expect(todayLines).toHaveBeenCalledTimes(1);
  expect(todayCorrections.mock.lastCall?.[5]).toEqual({ kept: true });
  expect(comingUp.mock.lastCall?.[3]).toEqual({ kept: true });
});

it("nothing to do today: the corrections are a counter only", async () => {
  todayLines.mockResolvedValue(day(0, 0));
  await show();
  const block = within(screen.getByRole("region", { name: "À corriger" }));
  expect(block.queryByText("Formation expirée")).toBeNull();
  expect(block.getByRole("link", { name: "3 choses à corriger" })).toHaveAttribute(
    "href",
    "/?voir=corriger",
  );
});

it("nothing to do and nothing to correct is said in words", async () => {
  todayCorrections.mockResolvedValue(corrections(0));
  listMyTodos.mockResolvedValue({ open: [], done: [] });
  await show();
  expect(screen.getByText("Ta liste est vide")).toBeInTheDocument();
  const block = within(screen.getByRole("region", { name: "À corriger" }));
  expect(block.getByText("Rien à corriger pour toi.")).toBeInTheDocument();
  expect(block.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
    "href",
    "/?voir=corriger&pour=tous",
  );
});

it("?voir=corriger shows the corrections in place of the tasks, and a way back", async () => {
  await show({ voir: "corriger", priorite: "HIGH" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Aujourd'hui");
  expect(screen.getByRole("heading", { level: 2, name: "À corriger" })).toBeInTheDocument();
  expect(todayCorrections.mock.lastCall?.[3]).toMatchObject({ priority: "HIGH", scope: "mine" });
  expect(screen.getByText("Formation expirée", { selector: "summary *" })).toBeInTheDocument();
  expect(screen.queryByText("Trousses du poste")).toBeNull();
  expect(screen.queryByRole("region", { name: "À venir" })).toBeNull();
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
