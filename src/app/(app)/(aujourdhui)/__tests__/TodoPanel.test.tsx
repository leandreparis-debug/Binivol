import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  return { useRouter: () => router, usePathname: () => "/confiees", useSearchParams: () => params };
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
    // The fresh note shows before the button is free again.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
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
      expect(replace).toHaveBeenCalledWith("/confiees", { scroll: false });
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

describe("the quick buttons", () => {
  const TODAY = "2026-12-29";
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T10:00:00Z`) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const mineToo = { id: "u1", name: "Alex Démo" };
  const received = (over: Record<string, unknown> = {}) =>
    task({
      dueDate: TODAY,
      assignees: [mineToo, { id: "u3", name: "Noa Démo" }],
      mine: { assignedByName: "Camille Démo", position: 0 },
      ...over,
    });
  const colleagues = () =>
    within(screen.getByRole("group", { name: "Confier à" }))
      .queryAllByRole("button")
      .map((b) => b.textContent);

  it("« Reporter à demain » changes the day only, and keeps what is being typed", async () => {
    await open(received());
    await userEvent.type(screen.getByLabelText("Note"), "Appeler avant");
    actions.todoDetailAction.mockResolvedValue({
      ok: true,
      data: received({ dueDate: "2026-12-30" }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Reporter à demain" }));
    expect(actions.updateTodoAction).toHaveBeenCalledWith({ todoId: "t1", dueDate: "2026-12-30" });
    expect(await screen.findByText("Tâche reportée à demain.")).toBeInTheDocument();
    expect(screen.getByLabelText("Échéance")).toHaveValue("2026-12-30");
    expect(screen.getByLabelText("Note")).toHaveValue("Appeler avant");
    // Its button goes away with the new day: the focus stays in the panel.
    expect(screen.queryByRole("button", { name: "Reporter à demain" })).toBeNull();
    expect(screen.getByRole("button", { name: "Confier" })).toHaveFocus();
  });

  it("« Reporter à demain » is offered without a date too", async () => {
    await open(received({ dueDate: null }));
    expect(screen.getByRole("button", { name: "Reporter à demain" })).toBeInTheDocument();
  });

  it.each([
    ["tomorrow", "2026-12-30"],
    ["later: it would be brought forward", "2027-01-04"],
  ])("« Reporter à demain » is not offered on a task due %s", async (_, dueDate) => {
    await open(received({ dueDate }));
    expect(screen.queryByRole("button", { name: "Reporter à demain" })).toBeNull();
    expect(screen.getByRole("button", { name: "Confier" })).toBeInTheDocument();
  });

  it("« Confier » asks who, then the task goes from me to her; the others keep it", async () => {
    await open(received());
    const button = screen.getByRole("button", { name: "Confier" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button);
    // Whoever has it already is not offered, nor am I.
    expect(colleagues()).toEqual(["Camille Démo"]);
    actions.todoDetailAction.mockResolvedValue({
      ok: true,
      data: received({ assignees: [people[2], people[1]], mine: null }),
    });
    await userEvent.click(
      within(screen.getByRole("group", { name: "Confier à" })).getByRole("button", {
        name: "Camille Démo",
      }),
    );
    expect(actions.updateTodoAction).toHaveBeenCalledWith({
      todoId: "t1",
      assigneeIds: ["u3", "u2"],
    });
    expect(await screen.findByText("Tâche confiée à Camille Démo.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Confier à" })).toBeNull();
    expect(button).toHaveFocus();
    expect(screen.getByLabelText("Camille Démo")).toBeChecked();
    expect(screen.getByLabelText("Alex Démo (toi)")).not.toBeChecked();
  });

  it("before a private task is given, says that everybody will see it", async () => {
    await open(mineAlone());
    await userEvent.click(screen.getByRole("button", { name: "Confier" }));
    expect(screen.getByRole("group", { name: "Confier à" })).toHaveAccessibleDescription(
      "Tous les responsables verront cette tâche, sa note et ses commentaires.",
    );
  });

  it("a task of a project is only given to its members", async () => {
    await open(mineAlone({ project: { id: "p1", name: "Forum", color: "INK" } }));
    await userEvent.click(screen.getByRole("button", { name: "Confier" }));
    expect(colleagues()).toEqual(["Camille Démo"]);
  });

  it("nobody left to give it to: says so", async () => {
    await open(received({ assignees: people }));
    await userEvent.click(screen.getByRole("button", { name: "Confier" }));
    expect(colleagues()).toEqual([]);
    expect(screen.getByText("Personne d'autre à qui la confier ici.")).toBeInTheDocument();
  });

  it("a refusal is shown and nothing changes", async () => {
    await open(received());
    actions.updateTodoAction.mockResolvedValue({ ok: false, error: "Cette tâche est archivée." });
    await userEvent.click(screen.getByRole("button", { name: "Reporter à demain" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette tâche est archivée.");
    expect(screen.queryByText("Tâche reportée à demain.")).toBeNull();
    expect(screen.getByLabelText("Échéance")).toHaveValue(TODAY);
  });

  it("a finished task has none of them", async () => {
    await open(received({ completedAt: new Date() }));
    expect(screen.queryByRole("button", { name: "Reporter à demain" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confier" })).toBeNull();
  });
});
