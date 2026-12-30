import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { TodoView } from "@/server/services/todos";
import { TodoList } from "../TodoList";

const m = vi.hoisted(() => ({ setTodoCompletedAction: vi.fn(), refresh: vi.fn() }));
vi.mock("../actions", () => ({ ...m, reorderTodosAction: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { refresh: m.refresh };
  return {
    useRouter: () => router,
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(),
  };
});

const task: TodoView = {
  id: "t1",
  title: "Compter les lots",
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
};
const finish = async (already: boolean) => {
  m.setTodoCompletedAction.mockResolvedValue({ ok: true, data: { id: "t1", already } });
  render(<TodoList layout="flat" open={[task]} done={[]} actorId="u1" today="2026-11-06" />);
  await userEvent.click(screen.getByRole("checkbox", { name: "Terminer : Compter les lots" }));
};

it("a task just finished can be undone", async () => {
  await finish(false);
  expect(await screen.findByRole("status")).toHaveTextContent("Tâche terminée.");
  expect(screen.getByRole("button", { name: "Annuler" })).toBeInTheDocument();
});

it("finished meanwhile by somebody else: says so, nothing to undo", async () => {
  await finish(true);
  expect(await screen.findByRole("status")).toHaveTextContent("Tâche déjà terminée.");
  expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull();
  expect(m.refresh).toHaveBeenCalled();
});
