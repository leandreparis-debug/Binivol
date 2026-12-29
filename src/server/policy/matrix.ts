import type { Perimeter, Profile } from "@/generated/prisma/enums";
import { POLICY_ACTIONS, type PolicyAction } from "@/lib/actions";

/**
 * The access matrix, as data. `can()` applies it; `pnpm docs:permissions`
 * turns it into docs/permissions.md. Change the rules here, nowhere else.
 */

/**
 * When a grant applies.
 * - `always`: no condition;
 * - `inScope`: the person « relève » of the profile (see `relevesOf`). No rule
 *   uses it today: it stays so that a restriction can be put back (tested);
 * - `todoShared` (« À faire »): the task is not private, or the actor is its
 *   author (see `isPrivateTodo`); without a task, always (her own list).
 */
export type Condition = "always" | "inScope" | "todoShared";

/**
 * What an action applies to: nothing, a person, a person and a function, a
 * task, a task or a project or nothing (one's own list), or a project. A
 * missing resource refuses, except for `none` and `todoOrList`.
 */
export type Target =
  "none" | "person" | "personAndFunction" | "todo" | "todoOrList" | "todoProject";

/** Every active account, whatever its functions, even without any. */
export const ANY = "ANY";

export interface Grant {
  profiles: readonly Profile[] | typeof ANY;
  when: Condition;
}

export interface ActionRule {
  target: Target;
  grants: readonly Grant[];
}

export const ALL_PROFILES: readonly Profile[] = [
  "TOPAZE",
  "ACTION",
  "LASER",
  "FORMAT",
  "FORMAT_GP",
  "DIAMANT",
];

/** Profiles whose scope is a perimeter of the reference list. */
export const PROFILE_PERIMETER: Partial<Record<Profile, Perimeter>> = {
  ACTION: "ACTION",
  LASER: "LASER",
  FORMAT_GP: "FORMAT_GP",
};

const everyone = (target: Target): ActionRule => ({
  target,
  grants: [{ profiles: ANY, when: "always" }],
});
const sharedTodo = (target: Target): ActionRule => ({
  target,
  grants: [{ profiles: ANY, when: "todoShared" }],
});

/**
 * One rule: every active responsible may do everything. The only exception is
 * a private task, reserved to its author. To put a restriction back, list the
 * profiles and a condition here (docs/permissions.md is generated from it).
 */
export const MATRIX = {
  // People
  "person.directory.read": everyone("person"),
  "person.full.read": everyone("person"),
  "person.sensitive.read": everyone("person"),
  "person.update": everyone("person"),
  "person.status.change": everyone("person"),
  "b3.manage": everyone("person"),
  "person.return": everyone("person"),
  "person.nivol.correct": everyone("person"),
  "training.read": everyone("person"),
  "training.write": everyone("person"),
  "trainingSession.manage": everyone("none"),
  "trainingWish.manage": everyone("person"),
  "appointment.read": everyone("person"),
  "appointment.write": everyone("personAndFunction"),
  "candidacy.manage": everyone("person"),
  "candidacy.create": everyone("none"),
  "candidacy.finalize.undo": everyone("person"),
  "dossier.manage": everyone("person"),
  "mentorship.manage": everyone("person"),
  "followUp.manage": everyone("person"),
  "document.read": everyone("person"),
  "document.upload": everyone("person"),
  "document.archived.read": everyone("person"),
  // Administration, exports and logs
  "user.manage": everyone("none"),
  "reference.manage": everyone("none"),
  "setting.manage": everyone("none"),
  "reminderRule.manage": everyone("none"),
  "audit.read": everyone("none"),
  "accessLog.read": everyone("none"),
  "person.export": everyone("none"),
  "import.run": everyone("none"),
  "mail.log.read": everyone("none"),
  "notification.readOwn": everyone("none"),
  // Alerts (step 12): the subject of each rule is in `./alerts.ts`
  "alert.training.read": everyone("person"),
  "alert.integration.read": everyone("person"),
  "alert.admin.read": everyone("person"),
  "person.purge": everyone("none"),
  "person.gdprExport": everyone("person"),
  "training.matrix.export": everyone("none"),
  "dashboard.dlus.read": everyone("none"),
  // « À faire » (step 16): everything but the private tasks of the others
  "todo.read": sharedTodo("todoOrList"),
  "todo.write": sharedTodo("todoOrList"),
  "todo.manage": sharedTodo("todo"),
  "todo.project.manage": everyone("todoProject"),
} as const satisfies Record<PolicyAction, ActionRule>;

/** Every action of the matrix, in the documented order. */
export const MATRIX_ACTIONS: readonly PolicyAction[] = POLICY_ACTIONS;

/** French wording of each condition (docs, `/moi`). */
export const CONDITION_LABELS: Record<Condition, string> = {
  always: "Oui",
  todoShared: "Oui, sauf la tâche privée d'un autre responsable",
  inScope: "Si la personne relève de la fonction",
};

/** From the most to the least permissive, to summarise several grants. */
export const CONDITION_ORDER: readonly Condition[] = ["always", "todoShared", "inScope"];
