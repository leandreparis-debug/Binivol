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
const mineAlone = (over: Record<string, unknown> = {}) =>
  task({
    owner: { id: "u1", name: "Alex Démo" },
    assignees: [{ id: "u1", name: "Alex Démo" }],
    ...over,
  });
const SHARED =
  "En l'enregistrant ainsi, tous les responsables verront cette tâche, sa note et ses commentaires.";
const PRIVATE = "En l'enregistrant ainsi, toi seul verras cette tâche.";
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

  it("sends only what changed: the note and the project of a colleague stay", async () => {
    await open(task({ note: "Note d'hier", project: { id: "p1", name: "Forum", color: "INK" } }));
    const title = screen.getByRole("textbox", { name: /^Titre/ });
    await userEvent.clear(title);
    await userEvent.type(title, "Réserver la grande salle");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith({
      todoId: "t1",
      title: "Réserver la grande salle",
    });
  });

  it("empties a note, a day and a project when asked", async () => {
    await open(
      task({
        note: "Note",
        dueDate: "2026-12-30",
        project: { id: "p1", name: "Forum", color: "INK" },
      }),
    );
    await userEvent.clear(screen.getByLabelText("Note"));
    await userEvent.clear(screen.getByLabelText("Échéance"));
    await userEvent.selectOptions(screen.getByLabelText("Projet"), "Aucun projet");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith({
      todoId: "t1",
      note: null,
      dueDate: null,
      projectId: null,
    });
  });

  it("shows after saving what a colleague wrote, and does not send the old text again", async () => {
    await open(task({ note: "Note d'hier" }));
    actions.todoDetailAction.mockResolvedValue({
      ok: true,
      data: task({ note: "Note de Camille", dueDate: "2026-12-30" }),
    });
    await userEvent.type(screen.getByLabelText("Échéance"), "2026-12-30");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Note")).toHaveValue("Note de Camille");
    });
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenLastCalledWith({ todoId: "t1" });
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

describe("who will see my task", () => {
  it("warns before a private task becomes visible to everybody: an assignee added", async () => {
    await open(mineAlone());
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    await userEvent.click(screen.getByLabelText("Camille Démo"));
    expect(status).toHaveTextContent(SHARED);
    await userEvent.click(screen.getByLabelText("Camille Démo"));
    expect(status).toBeEmptyDOMElement();
  });

  it("warns before a private task becomes visible to everybody: a project chosen", async () => {
    await open(mineAlone());
    await userEvent.selectOptions(screen.getByLabelText("Projet"), "Forum");
    expect(screen.getByRole("status")).toHaveTextContent(SHARED);
  });

  it("says when my shared task becomes private again", async () => {
    await open(mineAlone({ assignees: [{ id: "u2", name: "Camille Démo" }] }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await userEvent.click(screen.getByLabelText("Camille Démo"));
    expect(screen.getByRole("status")).toHaveTextContent(PRIVATE);
  });

  it("does not suggest that only the ticked people see it", async () => {
    await open(mineAlone());
    expect(screen.queryByText(/tâche partagée/)).toBeNull();
    expect(
      screen.getByRole("group", { name: "Dans la liste de (un ou plusieurs responsables)" }),
    ).toBeInTheDocument();
  });
});

describe("assignees out of the choices", () => {
  it("a former member stays in the list, and can be ticked again", async () => {
    await open(task({ project: { id: "p1", name: "Forum", color: "INK" } }));
    const noa = screen.getByLabelText("Noa Démo");
    await userEvent.click(noa);
    expect(noa).not.toBeChecked();
    expect(screen.getByLabelText("Noa Démo")).toBeInTheDocument();
  });

  it("a deactivated account can be unticked", async () => {
    await open(task({ assignees: [{ id: "u9", name: "Dominique Démo" }] }));
    await userEvent.click(screen.getByLabelText("Dominique Démo"));
    await userEvent.click(screen.getByLabelText("Camille Démo"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeIds: ["u2"] }),
    );
  });

  const COMES =
    "Son auteur n'a plus de compte actif. En l'enregistrant ainsi, cette tâche arrive dans ta liste.";
  const gone = { id: "u9", name: "Dominique Démo" };

  it("the author's account is inactive: nobody left means it comes to me", async () => {
    await open(task({ owner: gone }));
    await userEvent.click(screen.getByLabelText("Noa Démo"));
    expect(screen.getByRole("status")).toHaveTextContent(COMES);
    // Saved: it is in my list, nothing more to announce.
    actions.todoDetailAction.mockResolvedValue({
      ok: true,
      data: task({ owner: gone, assignees: [{ id: "u1", name: "Alex Démo" }] }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Alex Démo (toi)")).toBeChecked();
    });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("only the inactive author left: it comes to me, she would not see it", async () => {
    await open(task({ owner: gone, assignees: [gone, { id: "u3", name: "Noa Démo" }] }));
    await userEvent.click(screen.getByLabelText("Noa Démo"));
    expect(screen.getByRole("status")).toHaveTextContent(COMES);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith({ todoId: "t1", assigneeIds: [] });
  });

  it("the inactive author alone, out of the project: it comes to me", async () => {
    await open(
      task({ owner: gone, assignees: [gone], project: { id: "p1", name: "Forum", color: "INK" } }),
    );
    await userEvent.selectOptions(screen.getByLabelText("Projet"), "Aucun projet");
    expect(screen.getByRole("status")).toHaveTextContent(COMES);
  });
});
