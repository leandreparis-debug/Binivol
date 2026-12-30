import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuickAdd } from "../QuickAdd";
import { QuickAddDraftProvider } from "../QuickAddDraft";

const { createTodoAction, linkablePersonAction, refresh, address } = vi.hoisted(() => ({
  createTodoAction: vi.fn(),
  linkablePersonAction: vi.fn(),
  refresh: vi.fn(),
  address: { search: "" },
}));

vi.mock("../actions", () => ({ createTodoAction, linkablePersonAction }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.search),
}));

/** Two tabs: the layout (provider) stays, each page mounts its own field. */
const tab = (name: string) => (
  <QuickAddDraftProvider>
    <QuickAdd
      key={name}
      today="2026-12-29"
      actorId="u1"
      responsibles={[{ id: "u2", name: "Camille Démo" }]}
      projects={[
        { id: "p1", name: "Forum", memberIds: ["u1", "u2"], mine: true },
        { id: "p2", name: "Forum d'hiver", memberIds: ["u2"], mine: false },
        { id: "p3", name: "Collecte", memberIds: ["u2"], mine: false },
      ]}
    />
  </QuickAddDraftProvider>
);
const field = () => screen.getByLabelText("Nouvelle tâche");

beforeEach(() => {
  vi.clearAllMocks();
  address.search = "";
});

it("keeps the text and the options when the tab changes", async () => {
  const view = render(tab("Ma liste"));
  await userEvent.type(field(), "Acheter des piles demain");
  await userEvent.click(screen.getByRole("button", { name: /^Options/ }));
  await userEvent.selectOptions(screen.getByLabelText("Projet"), "Forum");
  await userEvent.click(screen.getByLabelText("Camille Démo"));

  view.rerender(tab("Confiées"));

  expect(field()).toHaveValue("Acheter des piles demain");
  const chips = screen.getByRole("list", { name: "Ce qui sera enregistré" });
  expect(chips).toHaveTextContent("30/12/2026");
  expect(chips).toHaveTextContent("Pour : Camille Démo");
  expect(chips).toHaveTextContent("Projet : Forum");
});

it.each([
  ["an error", { ok: false, error: "Enregistrement impossible." }, "Acheter des piles"],
  ["a success", { ok: true, data: {} }, ""],
])("shows on the new tab %s returned after leaving", async (_, result, left) => {
  let answer: (value: unknown) => void = () => undefined;
  createTodoAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const view = render(tab("Ma liste"));
  await userEvent.type(field(), "Acheter des piles{Enter}");

  view.rerender(tab("Confiées"));
  expect(field()).toHaveValue("Acheter des piles");
  await act(async () => {
    answer(result);
    await Promise.resolve();
  });

  expect(field()).toHaveValue(left);
  if (result.ok) expect(screen.queryByRole("alert")).toBeNull();
  else expect(screen.getByRole("alert")).toHaveTextContent("Enregistrement impossible.");
});

it("adds one task when Enter is pressed twice", async () => {
  createTodoAction.mockReturnValue(new Promise(() => undefined));
  render(tab("Ma liste"));
  await userEvent.type(field(), "Acheter des piles{Enter}{Enter}");
  expect(createTodoAction).toHaveBeenCalledTimes(1);
});

it("keeps what is typed while the previous task is being sent, without its options", async () => {
  let answer: (value: unknown) => void = () => undefined;
  createTodoAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  render(tab("Ma liste"));
  await userEvent.click(screen.getByRole("button", { name: /^Options/ }));
  await userEvent.click(screen.getByLabelText("Camille Démo"));
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await userEvent.clear(field());
  await userEvent.type(field(), "Appeler le garage");
  await act(async () => {
    answer({ ok: true, data: {} });
    await Promise.resolve();
  });

  expect(field()).toHaveValue("Appeler le garage");
  expect(screen.getByLabelText("Camille Démo")).not.toBeChecked();
  expect(screen.getByText("Tâche ajoutée : Acheter des piles.")).toBeInTheDocument();
});

it("sends the next task even if the list is still being refreshed", async () => {
  createTodoAction.mockResolvedValue({ ok: true, data: {} });
  // Like the router: a transition which lasts until the new page is there.
  refresh.mockImplementation(() => {
    startTransition(() => new Promise<void>(() => undefined));
  });
  render(tab("Ma liste"));
  await userEvent.type(field(), "Acheter des piles{Enter}");
  await waitFor(() => {
    expect(field()).toHaveValue("");
  });
  await userEvent.type(field(), "Appeler le garage{Enter}");
  expect(createTodoAction).toHaveBeenCalledTimes(2);
});

it("says under the field who will see the task", () => {
  render(tab("Ma liste"));
  expect(field()).toHaveAccessibleDescription(
    "Pour toi seul, elle reste privée. Confiée ou dans un projet, tous les responsables la voient.",
  );
});

it("offers my projects first, then the others", async () => {
  render(tab("Ma liste"));
  await userEvent.click(screen.getByRole("button", { name: /^Options/ }));
  const groups = within(screen.getByLabelText("Projet")).getAllByRole("group");
  expect(groups.map((g) => g.getAttribute("label"))).toEqual(["Mes projets", "Autres projets"]);
});

it("« #projet » means mine before the others, and finds the others too", async () => {
  render(tab("Ma liste"));
  await userEvent.type(field(), "Ranger #for");
  expect(screen.getByText("Projet : Forum")).toBeInTheDocument();
  await userEvent.clear(field());
  await userEvent.type(field(), "Ranger #collecte");
  expect(screen.getByText("Projet : Collecte")).toBeInTheDocument();
  await userEvent.clear(field());
  await userEvent.type(field(), "Ranger #absent{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Projet « #absent » introuvable.");
});

it("asks for a member when the project is not mine, then sends", async () => {
  createTodoAction.mockResolvedValue({ ok: true, data: {} });
  render(tab("Ma liste"));
  await userEvent.type(field(), "Ranger #collecte{Enter}");
  expect(createTodoAction).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Tu n'es pas membre de ce projet.");
  await userEvent.click(screen.getByLabelText("Camille Démo"));
  await userEvent.click(screen.getByRole("button", { name: "Ajouter la tâche" }));
  expect(createTodoAction).toHaveBeenCalledWith(
    expect.objectContaining({ projectId: "p3", assigneeIds: ["u2"] }),
  );
});

describe("« Ajouter une tâche » from the page of a person", () => {
  const camille = { ok: true, data: { id: "person1", name: "Camille Exemple" } };
  const add = () => userEvent.type(field(), "Rappeler{Enter}");
  let answer: (value: unknown) => void;
  beforeEach(() => {
    address.search = "personne=P-00012";
    createTodoAction.mockResolvedValue({ ok: true, data: {} });
    linkablePersonAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  });
  const found = (value: unknown) =>
    act(async () => {
      answer(value);
      await Promise.resolve();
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
    await waitFor(() => {
      expect(screen.queryByText("Lié à : Camille Exemple")).toBeNull();
    });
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
    await userEvent.click(screen.getByRole("button", { name: "Ajouter la tâche" }));
    expect(createTodoAction).toHaveBeenCalledWith(expect.objectContaining({ personId: null }));
  });
});
