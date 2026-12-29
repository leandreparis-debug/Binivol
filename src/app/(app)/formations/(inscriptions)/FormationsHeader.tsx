import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";
import { automationSettings } from "@/server/automationSettings";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { UrgenceSummaryButton } from "./UrgenceSummaryButton";

/** Title of the « Formations » section, shared by its tabs. */
export async function FormationsHeader() {
  const actor = await requirePageAccess("training.read");
  const { urgenceNotifyCodes } = await automationSettings(getDb());
  return (
    <PageHeader
      title="Formations"
      subtitle="Pegass fait foi pour les diplômes."
      className="mb-2"
      actions={
        canSome(actor, "trainingSession.manage") ? (
          <UrgenceSummaryButton codes={urgenceNotifyCodes} />
        ) : undefined
      }
    />
  );
}
