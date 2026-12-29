import type { Profile } from "@/generated/prisma/enums";
import type { PolicyAction } from "@/lib/actions";
import { POLICY_ACTION_LABELS } from "@/lib/labels";
import {
  ALL_PROFILES,
  ANY,
  MATRIX,
  PROFILE_PERIMETER,
  type ActionRule,
  type Grant,
} from "./matrix";
import type { Actor, PersonFacts, PolicyDecision, PolicyResource, TodoFacts } from "./types";

/**
 * True when the person « relève » of the profile:
 * - never when archived;
 * - DIAMANT: the person is in the DIAMANT scope (candidates included);
 * - ACTION, LASER, FORMAT_GP: the person is not a candidate and her perimeters
 *   contain the profile's perimeter;
 * - TOPAZE and FORMAT: nobody relève of them (they follow everybody).
 *
 * It gives no right: it tells whose work the person is.
 */
export function relevesOf(person: PersonFacts, profile: Profile): boolean {
  if (person.archived) return false;
  if (profile === "DIAMANT") return person.inDiamantScope;
  const perimeter = PROFILE_PERIMETER[profile];
  if (!perimeter) return false;
  return person.status !== "CANDIDATE" && person.perimeters.has(perimeter);
}

/** Profiles of whom the person relève (for display). */
export function profilesInCharge(person: PersonFacts): Profile[] {
  return (["ACTION", "LASER", "FORMAT_GP", "DIAMANT"] as const).filter((p) => relevesOf(person, p));
}

/**
 * A private task: without project and without any active assignee other than
 * its author. Only its author sees it, on every screen.
 */
export function isPrivateTodo(todo: TodoFacts): boolean {
  return !todo.hasProject && todo.assigneeIds.every((id) => id === todo.ownerId);
}

type PolicyActor = Pick<Actor, "profiles"> & { userId?: string };

/** The grant is for this actor: ANY, or one of her profiles. */
export function grantConcerns(grant: Grant, actor: Pick<Actor, "profiles">): boolean {
  return grant.profiles === ANY || grant.profiles.some((p) => actor.profiles.has(p));
}

function conditionHolds(
  grant: Grant,
  actor: PolicyActor,
  resource: PolicyResource | undefined,
): boolean {
  switch (grant.when) {
    case "always":
      return true;
    case "inScope": {
      const person = resource?.person;
      if (!person) return false;
      const profiles = grant.profiles === ANY ? ALL_PROFILES : grant.profiles;
      return profiles.some((p) => actor.profiles.has(p) && relevesOf(person, p));
    }
    case "todoShared": {
      if (!actor.userId) return false;
      const todo = resource?.todo;
      return !todo || !isPrivateTodo(todo) || todo.ownerId === actor.userId;
    }
  }
}

/**
 * Applies one rule: true as soon as one grant holds. `can()` calls it with the
 * rule of the matrix; exported so that a test proves a restriction still works.
 */
export function evaluate(rule: ActionRule, actor: PolicyActor, resource?: PolicyResource): boolean {
  if (missingResource(rule, resource)) return false;
  return rule.grants.some(
    (grant) => grantConcerns(grant, actor) && conditionHolds(grant, actor, resource),
  );
}

function missingResource(rule: ActionRule, resource: PolicyResource | undefined): string | null {
  if (rule.target === "none") return null;
  // Without a task: one's own list.
  if (rule.target === "todoOrList") return null;
  if (rule.target === "todo") return resource?.todo ? null : "Tâche non précisée.";
  if (rule.target === "todoProject") return resource?.project ? null : "Projet non précisé.";
  if (!resource?.person) return "Personne non précisée.";
  if (rule.target === "personAndFunction" && !resource.function) return "Fonction non précisée.";
  return null;
}

/**
 * The access policy. **Pure**: it never reads the database, every fact it
 * needs is passed in. Every active account has the same rights (`MATRIX`); an
 * unknown or deactivated account never gets an `Actor` (`loadActor`). The
 * « À faire » rules also need the actor's `userId`.
 *
 * @example can(actor, "person.sensitive.read", { person: facts })
 */
export function can(
  actor: PolicyActor,
  action: PolicyAction,
  resource?: PolicyResource,
): PolicyDecision {
  const rule: ActionRule = MATRIX[action];
  const label = POLICY_ACTION_LABELS[action];
  const missing = missingResource(rule, resource);
  if (missing) return { allowed: false, reason: `${label} : ${missing}` };
  if (evaluate(rule, actor, resource)) return { allowed: true, reason: `${label} : autorisé.` };
  if (actor.userId && resource?.todo && isPrivateTodo(resource.todo)) {
    return { allowed: false, reason: `${label} : Tâche privée de son auteur.` };
  }
  return { allowed: false, reason: `${label} : non autorisé.` };
}

/**
 * True when the actor holds the action for *some* resource (whatever the
 * condition). Used for menus, page entry and `/moi`; the final check on a
 * given person is always `can()`.
 */
export function canSome(actor: Pick<Actor, "profiles">, action: PolicyAction): boolean {
  const rule: ActionRule = MATRIX[action];
  return rule.grants.some((grant) => grantConcerns(grant, actor));
}

/**
 * How much of the person page the actor may open:
 * - `full`: `person.full.read` (every tab the other rights allow);
 * - `trainings`: `training.read` without `person.full.read` (nobody today): a
 *   header reduced to the directory fields and the Formations tab only;
 * - `null`: no person page (403, or 404 when the directory hides the person).
 */
export type PersonPageAccess = "full" | "trainings" | null;

export function personPageAccess(
  actor: Pick<Actor, "profiles">,
  person: PersonFacts,
): PersonPageAccess {
  if (can(actor, "person.full.read", { person }).allowed) return "full";
  if (can(actor, "training.read", { person }).allowed) return "trainings";
  return null;
}

/** Raised by `authorize` when the policy refuses. Pages turn it into a 403. */
export class ForbiddenError extends Error {
  readonly action: PolicyAction;

  constructor(action: PolicyAction, reason: string) {
    super(reason);
    this.name = "ForbiddenError";
    this.action = action;
  }
}

/** Like `can()`, but throws a `ForbiddenError` on refusal. */
export function authorize(
  actor: PolicyActor,
  action: PolicyAction,
  resource?: PolicyResource,
): void {
  const decision = can(actor, action, resource);
  if (!decision.allowed) throw new ForbiddenError(action, decision.reason);
}
