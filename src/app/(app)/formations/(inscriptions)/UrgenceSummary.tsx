import { requirePageAccess } from "@/server/auth/page";
import { automationSettings } from "@/server/automationSettings";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { UrgenceSummaryButton } from "./UrgenceSummaryButton";

/** « Récapitulatif TCAU » in the header of the Formations pages, for whoever manages the sessions. */
export async function UrgenceSummary() {
  const actor = await requirePageAccess("training.read");
  if (!canSome(actor, "trainingSession.manage")) return null;
  const { urgenceNotifyCodes } = await automationSettings(getDb());
  return <UrgenceSummaryButton codes={urgenceNotifyCodes} />;
}
