import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TodoPanel } from "../TodoPanel";

const actions = vi.hoisted(() => ({
  archiveTodoAction: vi.fn(),
  commentTodoAction: vi.fn(),
  todoDetailAction: vi.fn(),
  updateTodoAction: vi.fn(),
  withdrawFromTodoAction: vi.fn(),
}));
const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => {
  const params = new URLSearchParams("tache=t1");
  const router = { refresh: vi.fn(), replace };
  return { useRouter: () => router, usePathname: () => "/a-faire", useSearchParams: () => params };
});

const people = [
  { id: "u1", name: "Alex Démo" },
  { id: "u2", name: "Camille Démo" },
  { id: "u3", name: "Noa Démo" },
];
const task = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  title: "Réserver la salle",
  note: null,
  dueDate: null,
  completedAt: null,
  completedBy: null,
  owner: { id: "u2", name: "Camille Démo" },
  assignees: [{ id: "u3", name: "Noa Démo" }],
  mine: null,
  person: null,
  project: null,
  comments: [],
  canManage: true,
  ...over,
});
const open = async (todo: ReturnType<typeof task>) => {
  actions.todoDetailAction.mockResolvedValue({ ok: true, data: todo });
  render(
    <TodoPanel
      actorId="u1"
      responsibles={people}
      projects={[{ id: "p1", name: "Forum", memberIds: ["u1", "u2"], mine: true }]}
    />,
  );
  await screen.findByRole("button", { name: "Enregistrer" });
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, data: {} });
});

describe("a task of somebody else", () => {
  it("is deleted after a confirmation naming its author", async () => {
    await open(task());
    await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(actions.archiveTodoAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Supprimer cette tâche ?" });
    expect(dialog).toHaveAccessibleDescription(/créée par Camille Démo.*30 jours/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Supprimer la tâche" }));
    expect(actions.archiveTodoAction).toHaveBeenCalledWith({ todoId: "t1" });
  });

  it("changes project and people in one call, keeping only the members", async () => {
    await open(task());
    await userEvent.selectOptions(screen.getByLabelText("Projet"), "Forum");
    expect(screen.queryByLabelText("Noa Démo")).toBeNull();
    await userEvent.click(screen.getByLabelText("Camille Démo"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith(
      expect.objectContaining({ todoId: "t1", projectId: "p1", assigneeIds: ["u2"] }),
    );
  });

  it("warns when it becomes private again, then closes instead of showing an error", async () => {
    await open(task());
    expect(screen.queryByText(/redevient privée/)).toBeNull();
    await userEvent.click(screen.getByLabelText("Noa Démo"));
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(/Camille Démo, la verra/);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/a-faire", { scroll: false });
    });
    expect(actions.todoDetailAction).toHaveBeenCalledTimes(1);
  });

  it("keeps its archived project in the choices", async () => {
    await open(task({ project: { id: "p9", name: "Ancien projet", color: "INK" } }));
    expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Ancien projet");
  });
});

it("my own task is deleted at once: it can be restored from my list", async () => {
  await open(task({ owner: { id: "u1", name: "Alex Démo" } }));
  await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
  expect(actions.archiveTodoAction).toHaveBeenCalledWith({ todoId: "t1" });
});
