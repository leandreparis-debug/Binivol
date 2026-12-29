import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TodoView } from "@/server/services/todos";
import { TodoRow } from "../TodoRow";

vi.mock("next/navigation", () => ({
  usePathname: () => "/confiees",
  useSearchParams: () => new URLSearchParams(),
}));

const camille = { id: "u2", name: "Camille Démo", assignedByName: null };
const noa = { id: "u3", name: "Noa Démo", assignedByName: null };
const todo = (over: Partial<TodoView> = {}): TodoView => ({
  id: "t1",
  title: "Commander les brassards",
  note: null,
  dueDate: null,
  completedAt: null,
  completedBy: null,
  archivedAt: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  owner: { id: "u1", name: "Alex Démo" },
  project: null,
  person: null,
  assignees: [camille],
  mine: null,
  commentCount: 0,
  canManage: true,
  ...over,
});
const row = (over: Partial<TodoView>) => {
  render(
    <ul>
      <TodoRow todo={todo(over)} today="2026-12-29" actorId="u1" onToggle={vi.fn()} confidedView />
    </ul>,
  );
  return screen.getByTestId("todo-row");
};

it.each([
  [{ dueDate: "2027-01-05" }, "Camille Démo, pour mardi 5 janvier 2027", "En cours"],
  [{ dueDate: "2026-12-29" }, "Camille Démo, pour aujourd'hui", "En cours"],
  [{ dueDate: "2026-12-28" }, "Camille Démo, pour lundi 28 décembre", "En retard"],
  [{ assignees: [camille, noa] }, "Camille Démo et Noa Démo, sans date", "En cours"],
  [
    { completedAt: new Date("2026-12-28T10:00:00Z"), completedBy: noa, dueDate: "2026-12-27" },
    "Terminée par Noa Démo le 28/12/2026",
    "Terminé",
  ],
] as [Partial<TodoView>, string, string][])(
  "a confided task says who has it, for when, and its state: %j",
  (over, who, state) => {
    const item = row(over);
    expect(item).toHaveTextContent(who);
    const states = ["En cours", "En retard", "Terminé"].filter((s) => screen.queryByText(s));
    expect(states).toEqual([state]);
  },
);

it("the title opens the panel on the same tab", () => {
  row({});
  expect(screen.getByRole("link", { name: "Commander les brassards" })).toHaveAttribute(
    "href",
    "/confiees?tache=t1",
  );
});
