import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Actor } from "@/server/policy/types";
import { PersonTodos } from "../PersonTodos";

const { personTodos } = vi.hoisted(() => ({ personTodos: vi.fn() }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/todos", () => ({ personTodos }));

const actor: Actor = { userId: "u1", name: "Alex Démo", email: "a@b.test", profiles: new Set() };

it("says who has each task, and when nobody has it", async () => {
  const task = { dueDate: null, completedAt: null };
  personTodos.mockResolvedValue([
    { ...task, id: "t1", title: "Appeler", assignees: [{ id: "u1", name: "Alex Démo" }] },
    { ...task, id: "t2", title: "Relancer", assignees: [] },
  ]);
  render(await PersonTodos({ actor, personId: "p1", personRef: "P-00001" }));
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "AppelerToi",
    "RelancerPersonne pour l'instant",
  ]);
});
