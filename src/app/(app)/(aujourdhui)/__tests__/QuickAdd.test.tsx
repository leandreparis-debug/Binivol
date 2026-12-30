import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddTodoButton, AddTodoDialog } from "../AddTodo";
import { QuickAddDraftProvider } from "../QuickAddDraft";

const { createTodoAction, linkablePersonAction, refresh, replace, address } = vi.hoisted(() => ({
  createTodoAction: vi.fn(),
  linkablePersonAction: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  address: { search: "" },
}));

vi.mock("../actions", () => ({ createTodoAction, linkablePersonAction }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace }),
  useSearchParams: () => new URLSearchParams(address.search),
}));

/** Two tabs: the layout (draft, dialog) stays, each page has its own button. */
const tab = (name: string) => (
  <QuickAddDraftProvider>
    <AddTodoButton key={name} />
    <p>{name}</p>
    <AddTodoDialog
      actorId="u1"
      responsibles={[
        { id: "u1", name: "Alex Démo" },
        { id: "u2", name: "Camille Démo" },
        { id: "u3", name: "Noa Démo" },
      ]}
      projects={[
        { id: "p1", name: "Forum", memberIds: ["u1", "u2"], mine: true },
        { id: "p2", name: "Forum d'hiver", memberIds: ["u2"], mine: false },
        { id: "p3", name: "Collecte", memberIds: ["u2"], mine: false },
      ]}
    />
  </QuickAddDraftProvider>
);
const field = () => screen.getByLabelText("Quoi ?");
const button = (name: string) => screen.getByRole("button", { name });
const group = (name: string) => within(screen.getByRole("group", { name }));
const pressed = (name: string) =>
  group(name)
    .getAllByRole("button", { pressed: true })
    .map((b) => b.textContent);
const openDialog = async () => {
  await userEvent.click(button("Ajouter"));
  await screen.findByRole("dialog", { name: "Nouvelle tâche" });
};
const show = async () => {
  const view = render(tab("Ma liste"));
  await openDialog();
  return view;
};
const sent = () => createTodoAction.mock.lastCall?.[0] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  address.search = "";
  createTodoAction.mockResolvedValue({ ok: true, data: {} });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

it("« Ajouter » opens on the text; sent, it closes, says it, and gives the focus back", async () => {
  await show();
  expect(field()).toHaveFocus();
  expect(pressed("Pour qui ?")).toEqual(["Moi"]);
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(sent()).toEqual({
    title: "Acheter des piles",
    dueDate: null,
    projectId: null,
    personId: null,
    assigneeIds: [],
  });
  expect(screen.getByRole("status")).toHaveTextContent("Tâche ajoutée à ta liste.");
  expect(button("Ajouter")).toHaveFocus();
  expect(refresh).toHaveBeenCalled();
});

it("a day and somebody, by the buttons", async () => {
  await show();
  await userEvent.type(field(), "Acheter des piles");
  await userEvent.click(button("Aujourd'hui"));
  expect(pressed("Pour quand ?")).toEqual(["Aujourd'hui"]);
  await userEvent.click(button("Demain"));
  expect(pressed("Pour quand ?")).toEqual(["Demain"]);
  expect(screen.getByLabelText("Autre date")).toHaveValue("2026-12-30");
  await userEvent.click(button("Camille Démo"));
  expect(pressed("Pour qui ?")).toEqual(["Camille Démo"]);
  await userEvent.click(button("Moi"));
  expect(pressed("Pour qui ?")).toEqual(["Moi", "Camille Démo"]);
  await userEvent.click(button("Moi"));
  await userEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Ajouter" }),
  );
  expect(sent()).toMatchObject({ dueDate: "2026-12-30", assigneeIds: ["u2"] });
  expect(await screen.findByText("Tâche confiée à Camille Démo.")).toBeInTheDocument();
});

it("the shortcuts typed show on the buttons, which take them back", async () => {
  await show();
  await userEvent.type(field(), "Acheter des piles demain @camille #forum");
  expect(pressed("Pour quand ?")).toEqual(["Demain"]);
  expect(pressed("Pour qui ?")).toEqual(["Camille Démo"]);
  expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Forum");
  await userEvent.click(button("Demain"));
  await userEvent.click(button("Camille Démo"));
  await userEvent.selectOptions(screen.getByLabelText("Projet"), "Aucun projet");
  expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Aucun projet");
  await userEvent.type(field(), "{Enter}");
  expect(sent()).toEqual({
    title: "Acheter des piles",
    dueDate: null,
    projectId: null,
    personId: null,
    assigneeIds: [],
  });
});

it("says when a « @name » is nobody", async () => {
  await show();
  await userEvent.type(field(), "Ranger @zoe");
  expect(screen.getByText("@zoe : responsable inconnu ou ambigu")).toBeInTheDocument();
});

it("an empty text is refused, and the focus goes to it", async () => {
  await show();
  await userEvent.click(button("Demain"));
  await userEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Ajouter" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Écris d'abord ce qu'il y a à faire.");
  expect(field()).toHaveFocus();
  expect(createTodoAction).not.toHaveBeenCalled();
});

it("closed or on another tab, the draft is kept", async () => {
  const view = await show();
  await userEvent.type(field(), "Acheter des piles demain");
  await userEvent.selectOptions(screen.getByLabelText("Projet"), "Forum");
  await userEvent.click(button("Camille Démo"));
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();

  view.rerender(tab("Confiées"));
  await openDialog();

  expect(field()).toHaveValue("Acheter des piles demain");
  expect(pressed("Pour quand ?")).toEqual(["Demain"]);
  expect(pressed("Pour qui ?")).toEqual(["Camille Démo"]);
  expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Forum");
});

it.each([
  ["an error", { ok: false, error: "Enregistrement impossible." }],
  ["a success", { ok: true, data: {} }],
])("shows on the new tab %s returned after leaving", async (_, result) => {
  let answer: (value: unknown) => void = () => undefined;
  createTodoAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const view = await show();
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await userEvent.keyboard("{Escape}");
  view.rerender(tab("Confiées"));
  await act(async () => {
    answer(result);
    await Promise.resolve();
  });

  if (result.ok) {
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Tâche ajoutée à ta liste.");
    await openDialog();
    expect(field()).toHaveValue("");
  } else {
    // Nothing is lost in silence: the dialog comes back with the text and the reason.
    expect(await screen.findByRole("alert")).toHaveTextContent("Enregistrement impossible.");
    expect(field()).toHaveValue("Acheter des piles");
  }
});

it("adds one task when Enter is pressed twice", async () => {
  createTodoAction.mockReturnValue(new Promise(() => undefined));
  await show();
  await userEvent.type(field(), "Acheter des piles{Enter}{Enter}");
  expect(createTodoAction).toHaveBeenCalledTimes(1);
});

it("keeps what is typed while the previous task is being sent, without its options", async () => {
  let answer: (value: unknown) => void = () => undefined;
  createTodoAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await show();
  await userEvent.click(button("Camille Démo"));
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await userEvent.clear(field());
  await userEvent.type(field(), "Appeler le garage");
  await act(async () => {
    answer({ ok: true, data: {} });
    await Promise.resolve();
  });

  expect(field()).toHaveValue("Appeler le garage");
  expect(pressed("Pour qui ?")).toEqual(["Moi"]);
  expect(screen.getByText("Tâche confiée à Camille Démo.")).toBeInTheDocument();
});

it("sends the next task even if the list is still being refreshed", async () => {
  // Like the router: a transition which lasts until the new page is there.
  refresh.mockImplementationOnce(() => {
    startTransition(() => new Promise<void>(() => undefined));
  });
  await show();
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await openDialog();
  await waitFor(() => {
    expect(field()).toHaveValue("");
  });
  await userEvent.type(field(), "Appeler le garage{Enter}");
  expect(createTodoAction).toHaveBeenCalledTimes(2);
});

it("says under the field who will see the task", async () => {
  await show();
  expect(field()).toHaveAccessibleDescription(
    /Pour toi seul, elle reste privée. Confiée ou dans un projet, tous les responsables la voient\./,
  );
});

it("offers my projects first, then the others", async () => {
  await show();
  const groups = within(screen.getByLabelText("Projet")).getAllByRole("group");
  expect(groups.map((g) => g.getAttribute("label"))).toEqual(["Mes projets", "Autres projets"]);
});

it("« #projet » means mine before the others, and finds the others too", async () => {
  await show();
  await userEvent.type(field(), "Ranger #for");
  expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Forum");
  await userEvent.clear(field());
  await userEvent.type(field(), "Ranger #collecte");
  expect(screen.getByLabelText("Projet")).toHaveDisplayValue("Collecte");
  await userEvent.clear(field());
  await userEvent.type(field(), "Ranger #absent{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Projet « #absent » introuvable.");
});

it("asks for a member when the project is not mine, then sends", async () => {
  await show();
  await userEvent.type(field(), "Ranger #collecte{Enter}");
  expect(createTodoAction).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Tu n'es pas membre de ce projet.");
  // Only its members, and nobody chosen in my name.
  expect(
    group("Pour qui ?")
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Camille Démo"]);
  await userEvent.click(button("Camille Démo"));
  await userEvent.type(field(), "{Enter}");
  expect(sent()).toMatchObject({ projectId: "p3", assigneeIds: ["u2"] });
});

it("somebody out of the chosen project is no longer chosen", async () => {
  await show();
  await userEvent.type(field(), "Ranger");
  await userEvent.click(button("Noa Démo"));
  await userEvent.selectOptions(screen.getByLabelText("Projet"), "Forum");
  expect(pressed("Pour qui ?")).toEqual(["Moi"]);
  await userEvent.type(field(), "{Enter}");
  expect(sent()).toMatchObject({ projectId: "p1", assigneeIds: [] });
});

describe("« Ajouter une tâche » from the page of a person", () => {
  const camille = { ok: true, data: { id: "person1", name: "Camille Exemple" } };
  const add = () => userEvent.type(field(), "Rappeler{Enter}");
  let answer: (value: unknown) => void;
  beforeEach(() => {
    address.search = "personne=P-00012";
    linkablePersonAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  });
  const found = (value: unknown) =>
    act(async () => {
      answer(value);
      await Promise.resolve();
    });

  it("opens at once, and leaves the address when it closes", async () => {
    render(tab("Ma liste"));
    expect(await screen.findByRole("dialog", { name: "Nouvelle tâche" })).toBeInTheDocument();
    await found(camille);
    expect(screen.getByText("Lié à : Camille Exemple")).toBeInTheDocument();
    window.history.replaceState(null, "", "/?personne=P-00012&tache=t1");
    await userEvent.keyboard("{Escape}");
    expect(replace).toHaveBeenCalledWith("/?tache=t1", { scroll: false });
    window.history.replaceState(null, "", "/");
  });

  it("sent before the person is known, it waits for her", async () => {
    render(tab("Ma liste"));
    await add();
    expect(createTodoAction).not.toHaveBeenCalled();
    await found(camille);
    await waitFor(() => {
      expect(createTodoAction).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Rappeler", personId: "person1" }),
      );
    });
    // The next task is not linked.
    await openDialog();
    expect(screen.queryByText("Lié à : Camille Exemple")).toBeNull();
    await userEvent.type(field(), "Autre chose{Enter}");
    expect(createTodoAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Autre chose", personId: null }),
    );
  });

  it("the link removed by hand is not sent", async () => {
    render(tab("Ma liste"));
    await found(camille);
    await userEvent.click(screen.getByRole("button", { name: /^Retirer « Lié à/ }));
    await add();
    expect(createTodoAction).toHaveBeenCalledWith(expect.objectContaining({ personId: null }));
  });

  it.each([
    ["not found", { ok: true, data: null }],
    ["refused", { ok: false, error: "Action impossible." }],
  ])("the person %s: says it, and adds the task without her only when sent again", async (_, r) => {
    render(tab("Ma liste"));
    await add();
    await found(r);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cette personne n'a pas pu être liée à la tâche. Envoie de nouveau pour l'ajouter sans elle.",
    );
    expect(createTodoAction).not.toHaveBeenCalled();
    expect(field()).toHaveValue("Rappeler");
    await userEvent.type(field(), "{Enter}");
    expect(createTodoAction).toHaveBeenCalledWith(expect.objectContaining({ personId: null }));
  });
});
