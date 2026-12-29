import type { FollowUpKind } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { automationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import { coreModules, handleItems, type CoreModule, type HandleItem } from "../personGlance";
import type { Actor, PersonFacts } from "../policy/types";
import { numericSettings } from "../settings";
import { alertsFor } from "./alerts";
import {
  openFollowUp,
  personAppointments,
  personTrainings,
  type PersonTrainings,
} from "./personProfile";
import { openTraineeIds } from "./trainees";
import { loadTrainingNeeds } from "./trainingNeeds";
import { referenceOptions } from "./trainings";

export interface PersonGlance {
  /** « À traiter », in order. */
  items: HandleItem[];
  /** « Peut faire »: names of the valid trainings, then of the functions active today. */
  canDo: string[];
  core: CoreModule[];
  /** The open follow-up point; `date` is null when none was fixed. */
  followUp: { id: string; kind: FollowUpKind; date: Date | null } | null;
  /** Read for the rest: the « Formations » tab shows them without reading them again. */
  trainings: PersonTrainings;
}

/**
 * Name of a training in « Peut faire »: the usual short code (PSE, TCAU), or
 * the label when the code is one of the workbook that nobody says (F_CI, I_GQS).
 */
export const canDoName = ({ code, label }: { code: string; label: string }) =>
  code.includes("_") ? label : code;

/**
 * What a person can do, and what is missing. Each read checks its own right.
 * Like the alert « Tronc commun incomplet », the core modules are to register
 * for somebody active or paused only.
 */
export async function personGlance(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  today: Date = toParisDay(),
): Promise<PersonGlance> {
  const [{ alertDays }, { coreTrainingCodes }, trainees] = await Promise.all([
    numericSettings(db),
    automationSettings(db),
    openTraineeIds(db, [personId], today),
  ]);
  const [trainings, groups, alerts, references, appointments, open] = await Promise.all([
    personTrainings(db, actor, personId, facts, alertDays, today),
    loadTrainingNeeds(db, actor, today, [personId]),
    alertsFor(db, actor, { day: today, personIds: [personId], scope: "all" }),
    referenceOptions(db, { kind: "TRAINING", includeInactive: true }),
    personAppointments(db, actor, personId, facts, today),
    openFollowUp(db, actor, personId, facts),
  ]);
  const lines = trainings.groups.flatMap((g) => g.lines);
  const core = coreModules(coreTrainingCodes, trainees.has(personId), lines, today, alertDays);
  const expected = !facts.archived && (facts.status === "ACTIVE" || facts.status === "PAUSED");
  return {
    items: handleItems(
      {
        lines,
        needs: groups.flatMap((g) => g.people),
        alerts,
        core: expected ? core : [],
        references,
      },
      today,
    ),
    canDo: [
      ...trainings.qualifications.filter((q) => q.deadline !== "expired").map(canDoName),
      ...new Set(appointments.active.map((a) => a.label)),
    ],
    core,
    followUp: open && { id: open.id, kind: open.kind, date: open.scheduledAt },
    trainings,
  };
}
