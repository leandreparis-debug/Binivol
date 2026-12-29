import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { QuickAdd } from "../QuickAdd";
import { QuickAddDraftProvider } from "../QuickAddDraft";

const { createTodoAction, refresh } = vi.hoisted(() => ({
  createTodoAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../actions", () => ({ createTodoAction, linkablePersonAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/** Two tabs: the layout (provider) stays, each page mounts its own field. */
const tab = (name: string) => (
  <QuickAddDraftProvider>
    <QuickAdd
      key={name}
      today="2026-12-29"
      actorId="u1"
      responsibles={[{ id: "u2", name: "Camille Démo" }]}
      projects={[{ id: "p1", name: "Forum", memberIds: ["u1", "u2"] }]}
    />
  </QuickAddDraftProvider>
);
const field = () => screen.getByLabelText("Nouvelle tâche");

beforeEach(() => {
  vi.clearAllMocks();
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
  expect(field()).toHaveValue("");
  await userEvent.type(field(), "Appeler le garage{Enter}");
  expect(createTodoAction).toHaveBeenCalledTimes(2);
});
