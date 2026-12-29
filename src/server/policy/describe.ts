import { POLICY_ACTIONS, type PolicyAction } from "@/lib/actions";
import { POLICY_ACTION_LABELS } from "@/lib/labels";
import { canSome, grantConcerns } from "./can";
import { CONDITION_LABELS, CONDITION_ORDER, MATRIX, type ActionRule } from "./matrix";
import type { Actor } from "./types";

export interface AllowedAction {
  action: PolicyAction;
  label: string;
  /** French wording of the widest condition that concerns the actor. */
  condition: string;
}

/** What the actor may do, generated from the policy (page /moi). */
export function allowedActions(actor: Pick<Actor, "profiles">): AllowedAction[] {
  return POLICY_ACTIONS.filter((action) => canSome(actor, action)).map((action) => {
    const rule: ActionRule = MATRIX[action];
    const held = rule.grants.filter((g) => grantConcerns(g, actor)).map((g) => g.when);
    const widest = CONDITION_ORDER.find((c) => held.includes(c)) ?? "always";
    return { action, label: POLICY_ACTION_LABELS[action], condition: CONDITION_LABELS[widest] };
  });
}
