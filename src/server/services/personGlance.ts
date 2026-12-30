import type { FollowUpKind } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { skillLabel } from "@/lib/skillLabel";
import { automationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import {
  companionCores,
  coreModules,
  handleItems,
  type CompanionCore,
  type CoreModule,
  type HandleItem,
} from "../personGlance";
import type { Actor, PersonFacts } from "../policy/types";
import { numericSettings } from "../settings";
import { alertsFor } from "./alerts";
import {
  openFollowUp,
  personAppointments,
  personTrainings,
  type PersonTrainings,
} from "./personProfile";
import { isHeld } from "../trainingSummary";
import { openTraineeIds } from "./trainees";
import { loadTrainingNeeds } from "./trainingNeeds";
import { referenceOptions } from "./trainings";

export interface PersonGlance {
  /** « À traiter », in order. */
  items: HandleItem[];
  /** « Peut faire »: names of the valid trainings, then of the functions active today. */
  canDo: string[];
  core: CoreModule[];
  /** « Tronc commun PSE », once she holds the PSE. */
  companions: CompanionCore[];
  /** The open follow-up point; `date` is null when none was fixed. */
  followUp: { id: string; kind: FollowUpKind; date: Date | null } | null;
  /** Read for the rest: the « Formations » tab shows them without reading them again. */
  trainings: PersonTrainings;
}

/**
 * What a person can do, and what is missing. Each read checks its own right.
 * Like the alerts on them, the core modules and those of the PSE are to register
 * for somebody active or paused only.
 */
export async function personGlance(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  today: Date = toParisDay(),
): Promise<PersonGlance> {
  const [{ alertDays }, { coreTrainingCodes, requiredCompanions }, trainees] = await Promise.all([
    numericSettings(db),
    automationSettings(db),
    openTraineeIds(db, [personId], today),
  ]);
  const [trainings, groups, alerts, references, appointments, open] = await Promise.all([
    personTrainings(db, actor, personId, facts, alertDays, today),
    loadTrainingNeeds(db, actor, today, [personId], {
      coreTrainingCodes,
      requiredCompanions,
      trainees,
    }),
    alertsFor(db, actor, { day: today, personIds: [personId], scope: "all" }),
    referenceOptions(db, { kind: "TRAINING", includeInactive: true }),
    personAppointments(db, actor, personId, facts, today),
    openFollowUp(db, actor, personId, facts),
  ]);
  const lines = trainings.groups.flatMap((g) => g.lines);
  const core = coreModules(coreTrainingCodes, lines, today, alertDays);
  const companions = companionCores(requiredCompanions, lines, today, alertDays);
  const expected = !facts.archived && (facts.status === "ACTIVE" || facts.status === "PAUSED");
  return {
    items: handleItems(
      {
        lines,
        needs: groups.flatMap((g) => g.people),
        alerts,
        core: expected ? core : [],
        companions: expected ? companions : [],
        references,
      },
      today,
    ),
    canDo: [
      ...new Set(
        [...trainings.qualifications.filter(isHeld), ...appointments.active].map(
          ({ code, label }) => skillLabel(code, label),
        ),
      ),
    ],
    core,
    companions,
    followUp: open && { id: open.id, kind: open.kind, date: open.scheduledAt },
    trainings,
  };
}
