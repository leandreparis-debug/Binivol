import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { ProjectView } from "@/server/services/todos";
import { ProjectAdmin } from "../projets/[id]/ProjectAdmin";

const actions = vi.hoisted(() => ({
  addProjectMemberAction: vi.fn(),
  archiveProjectAction: vi.fn(),
  removeProjectMemberAction: vi.fn(),
  setProjectMemberRoleAction: vi.fn(),
  updateProjectAction: vi.fn(),
}));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const project: ProjectView = {
  id: "p1",
  name: "Forum",
  description: null,
  color: "INK",
  archivedAt: null,
  members: [{ id: "m1", userId: "u2", name: "Camille Démo", role: "OWNER" }],
  done: 0,
  total: 0,
  isMember: false,
  canManage: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, data: {} });
  render(
    <ProjectAdmin
      project={project}
      actorId="u1"
      responsibles={[
        { id: "u1", name: "Alex Démo" },
        { id: "u2", name: "Camille Démo" },
      ]}
    />,
  );
});

it("a responsible who is no member archives the project, asked twice", async () => {
  await userEvent.click(screen.getByRole("button", { name: "Archiver le projet" }));
  expect(actions.archiveProjectAction).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Archiver" }));
  expect(actions.archiveProjectAction).toHaveBeenCalledWith({ projectId: "p1" });
});

it("removing a member says what happens to her tasks; « Annuler » changes nothing", async () => {
  const remove = screen.getByRole("button", { name: "Retirer Camille Démo du projet" });
  await userEvent.click(remove);
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/quittent sa liste/);
  await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
  expect(actions.removeProjectMemberAction).not.toHaveBeenCalled();
  await userEvent.click(remove);
  await userEvent.click(screen.getByRole("button", { name: "Retirer du projet" }));
  expect(actions.removeProjectMemberAction).toHaveBeenCalledWith({ projectId: "p1", userId: "u2" });
});
