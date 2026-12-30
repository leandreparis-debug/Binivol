// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Perimeter, Profile } from "@/generated/prisma/enums";
import { POLICY_ACTIONS, type PolicyAction } from "@/lib/actions";
import {
  authorize,
  can,
  canSome,
  evaluate,
  ForbiddenError,
  isPrivateTodo,
  personPageAccess,
  relevesOf,
} from "@/server/policy/can";
import { ALL_PROFILES, ANY, MATRIX, type ActionRule } from "@/server/policy/matrix";
import type { FunctionFacts, PersonFacts, TodoFacts } from "@/server/policy/types";
import { sourceFiles } from "@/test/architecture/sourceFiles";

/*
 * One rule: every active responsible may do everything, whatever her
 * functions, even without any. The only exception is a private task.
 */

const volunteer: PersonFacts = {
  personId: "p",
  status: "ACTIVE",
  perimeters: new Set<Perimeter>(),
  inDiamantScope: false,
  archived: false,
};
const candidate: PersonFacts = { ...volunteer, status: "CANDIDATE", inDiamantScope: true };
const archived: PersonFacts = { ...volunteer, archived: true };
const chefPaps: FunctionFacts = { code: "CHEF_PAPS", managedBy: ["ACTION"] };

const none = { userId: "u0", profiles: new Set<Profile>() };
/** Without any function, then each function alone. */
const PROFILE_SETS = [new Set<Profile>(), ...ALL_PROFILES.map((p) => new Set<Profile>([p]))];

const NON_TODO_ACTIONS = POLICY_ACTIONS.filter((a) => !a.startsWith("todo."));
const TODO_ACTIONS = ["todo.read", "todo.write", "todo.manage"] as const;

const todoOf = (ownerId: string, over: Partial<TodoFacts> = {}): TodoFacts => ({
  todoId: "t",
  ownerId,
  assigneeIds: [ownerId],
  hasProject: false,
  ...over,
});
const privateOf = (ownerId: string) => todoOf(ownerId);
const confided = (ownerId: string, assigneeId: string) =>
  todoOf(ownerId, { assigneeIds: [assigneeId] });
const inProject = (ownerId: string) => todoOf(ownerId, { hasProject: true });
const projectOf = (ownerId: string) => ({
  projectId: "pr",
  memberIds: [ownerId],
  ownerIds: [ownerId],
});

describe("same rights for every active account", () => {
  it.each(NON_TODO_ACTIONS)("%s : tout compte, même sans fonction", (action) => {
    for (const profiles of PROFILE_SETS) {
      expect(canSome({ profiles }, action)).toBe(true);
      for (const person of [candidate, volunteer, archived]) {
        const decision = can({ userId: "u0", profiles }, action, { person, function: chefPaps });
        expect(decision.allowed, decision.reason).toBe(true);
      }
    }
  });

  it("mission.manage needs no function and no person", () => {
    expect(POLICY_ACTIONS).toContain("mission.manage");
    for (const profiles of PROFILE_SETS)
      expect(can({ userId: "u0", profiles }, "mission.manage").allowed).toBe(true);
  });

  it("journal.write needs no function, only a person", () => {
    expect(POLICY_ACTIONS).toContain("journal.write");
    for (const profiles of PROFILE_SETS)
      for (const person of [candidate, volunteer, archived])
        expect(can({ userId: "u0", profiles }, "journal.write", { person }).allowed).toBe(true);
  });

  it("the person page is always the full one", () => {
    for (const profiles of PROFILE_SETS)
      for (const person of [candidate, volunteer, archived])
        expect(personPageAccess({ profiles }, person)).toBe("full");
  });
});

describe("a missing resource still refuses", () => {
  // Written out: a list taken from the matrix would follow its mistakes.
  const NEEDS_A_PERSON: PolicyAction[] = [
    "person.directory.read",
    "person.full.read",
    "person.sensitive.read",
    "person.update",
    "person.status.change",
    "b3.manage",
    "person.return",
    "person.nivol.correct",
    "training.read",
    "training.write",
    "trainingWish.manage",
    "appointment.read",
    "candidacy.manage",
    "candidacy.finalize.undo",
    "dossier.manage",
    "followUp.manage",
    "journal.write",
    "trainee.manage",
    "document.read",
    "document.upload",
    "document.archived.read",
    "alert.training.read",
    "alert.integration.read",
    "alert.admin.read",
    "person.gdprExport",
    "appointment.write",
  ];

  it.each(NEEDS_A_PERSON)("%s without the person", (action) => {
    for (const profiles of PROFILE_SETS) {
      const decision = can({ userId: "u0", profiles }, action, { function: chefPaps });
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toContain("Personne non précisée");
    }
  });

  it("an appointment without the function", () => {
    const decision = can(none, "appointment.write", { person: volunteer });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("Fonction non précisée");
  });

  it("todo.manage without the task, todo.project.manage without the project", () => {
    expect(can(none, "todo.manage").allowed).toBe(false);
    expect(can(none, "todo.manage", { project: projectOf("a") }).allowed).toBe(false);
    expect(can(none, "todo.project.manage").allowed).toBe(false);
  });

  it("authorize throws a ForbiddenError with the reason", () => {
    expect(() => {
      authorize(none, "person.full.read");
    }).toThrow(ForbiddenError);
    expect(() => {
      authorize(none, "person.full.read", { person: volunteer });
    }).not.toThrow();
  });
});

describe("« À faire »: only a private task is reserved to its author", () => {
  it("tâche privée : son auteur seul", () => {
    for (const todo of [privateOf("a"), todoOf("a", { assigneeIds: [] })]) {
      expect(isPrivateTodo(todo)).toBe(true);
      for (const action of TODO_ACTIONS) {
        expect(can({ ...none, userId: "a" }, action, { todo }).allowed).toBe(true);
        for (const profiles of PROFILE_SETS) {
          const decision = can({ userId: "u0", profiles }, action, { todo });
          expect(decision.allowed).toBe(false);
          expect(decision.reason).toContain("Tâche privée de son auteur");
        }
      }
    }
  });

  it("tâche confiée ou de projet : tout le monde", () => {
    const shared = todoOf("a", { assigneeIds: ["a", "b"] });
    // A project without any member is still a project.
    for (const todo of [confided("a", "b"), shared, inProject("a")]) {
      expect(isPrivateTodo(todo)).toBe(false);
      for (const action of TODO_ACTIONS) expect(can(none, action, { todo }).allowed).toBe(true);
    }
    expect(can(none, "todo.project.manage", { project: projectOf("a") }).allowed).toBe(true);
    expect(can(none, "todo.read", { project: projectOf("a") }).allowed).toBe(true);
  });

  it("everybody has her own list (no task given)", () => {
    expect(can(none, "todo.read").allowed).toBe(true);
    expect(can(none, "todo.write").allowed).toBe(true);
  });

  it("refuses without a user id", () => {
    const anonymous = { profiles: new Set<Profile>(["TOPAZE"]) };
    expect(can(anonymous, "todo.read").allowed).toBe(false);
    expect(can(anonymous, "todo.read", { todo: confided("a", "b") }).allowed).toBe(false);
  });
});

describe("a restriction can be put back", () => {
  const restricted = (profile: Profile): ActionRule => ({
    target: "person",
    grants: [{ profiles: [profile], when: "inScope" }],
  });
  const holder = (...profiles: Profile[]) => ({ userId: "u0", profiles: new Set(profiles) });

  it("refuses a function whose scope is empty", () => {
    expect(evaluate(restricted("TOPAZE"), holder("TOPAZE"), { person: volunteer })).toBe(false);
  });

  it("allows only the listed function, and only in its scope", () => {
    expect(evaluate(restricted("DIAMANT"), holder("DIAMANT"), { person: candidate })).toBe(true);
    expect(evaluate(restricted("DIAMANT"), holder("DIAMANT"), { person: volunteer })).toBe(false);
    expect(evaluate(restricted("DIAMANT"), holder("ACTION"), { person: candidate })).toBe(false);
    expect(evaluate(restricted("DIAMANT"), none, { person: candidate })).toBe(false);
  });

  it("the real rules all use ANY", () => {
    for (const action of POLICY_ACTIONS)
      expect(MATRIX[action].grants.map((g) => g.profiles)).toEqual([ANY]);
  });
});

describe("relevesOf (scope of a function)", () => {
  const pse = { ...volunteer, perimeters: new Set<Perimeter>(["ACTION", "LASER"]) };

  it("follows the perimeters, never TOPAZE nor FORMAT", () => {
    expect(ALL_PROFILES.filter((p) => relevesOf(pse, p))).toEqual(["ACTION", "LASER"]);
    const trainer = { ...volunteer, perimeters: new Set<Perimeter>(["FORMAT_GP"]) };
    expect(ALL_PROFILES.filter((p) => relevesOf(trainer, p))).toEqual(["FORMAT_GP"]);
  });

  it("a candidate relève of DIAMANT only, even with PSC", () => {
    const withPsc = { ...candidate, perimeters: new Set<Perimeter>(["ACTION"]) };
    expect(ALL_PROFILES.filter((p) => relevesOf(withPsc, p))).toEqual(["DIAMANT"]);
  });

  it("an archived person relève of nobody", () => {
    const person = { ...pse, inDiamantScope: true, archived: true };
    expect(ALL_PROFILES.filter((p) => relevesOf(person, p))).toEqual([]);
  });
});

it("every action of the matrix is asked for somewhere", () => {
  const DEFINITIONS = /^src\/(lib\/(actions|labels)|server\/policy\/(matrix|permissionsDoc))\.ts$/;
  const code = sourceFiles()
    .filter(({ file }) => !file.includes("__tests__") && !DEFINITIONS.test(file))
    .map(({ content }) => content)
    .join("\n");
  expect(POLICY_ACTIONS.filter((action) => !code.includes(`"${action}"`))).toEqual([]);
});
