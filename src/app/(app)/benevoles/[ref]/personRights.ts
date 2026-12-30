import { isoDay } from "@/lib/todos";
import { canJoinMission } from "@/lib/missions";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import type { PersonHeader } from "@/server/services/personProfile";

/* Rules shared by the menu of actions and the tabs: the right, then what makes sense for the person. */

type Person = PersonHeader["person"];

/** Like `planFollowUp`: somebody active or paused, not archived. */
export const canPlanFollowUp = (actor: Actor, person: Person, facts: PersonFacts) =>
  (person.status === "ACTIVE" || person.status === "PAUSED") &&
  person.archivedAt === null &&
  can(actor, "followUp.manage", { person: facts }).allowed;

/** « Ajouter une mission » with her already on it, when she may be on one; otherwise null. */
export const addMissionHref = (actor: Actor, person: Person, day: Date) =>
  can(actor, "mission.manage").allowed &&
  canJoinMission({ ...person, archived: person.archivedAt !== null }, day)
    ? `/benevoles/missions/nouvelle?personne=${person.ref}`
    : null;

/** The B3 is only checked for a regular supervisor of minors. */
export const canRecordB3 = (actor: Actor, person: Person, facts: PersonFacts) =>
  person.regularMinorSupervisor === true && can(actor, "b3.manage", { person: facts }).allowed;

/** The open point as the form shows it. */
export const openPoint = (open: { scheduledAt: Date | null } | null) =>
  open && { date: open.scheduledAt && isoDay(open.scheduledAt) };
