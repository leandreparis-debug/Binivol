import type { Metadata } from "next";
import { DossierForm, DossierSubmitted } from "@/components/dossier/DossierForm";
import { InvalidLink } from "@/components/dossier/InvalidLink";
import { getDb } from "@/server/db";
import { SigningFlow } from "@/components/signature/SigningFlow";
import { candidateSession } from "@/server/dossier/current";
import { signingState } from "@/server/dossier/signing";
import { dossierFormView } from "@/server/services/dossierForm";
import {
  addDossierAttachmentAction,
  removeDossierAttachmentAction,
  saveDossierAction,
  signDossierAction,
  submitDossierAction,
} from "./actions";

export const metadata: Metadata = {
  title: "Dossier de bénévole",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * The candidate's dossier, behind the dossier cookie set by `/dossier/ouvrir`
 * (no responsible session, no token in the address).
 */
export default async function DossierPage() {
  const db = getDb();
  const session = await candidateSession(db);
  if (session.state === "none") return <InvalidLink />;
  if (session.state === "submitted") {
    return <DossierSubmitted signed previewBase="/dossier/apercu/" />;
  }
  if (session.state === "signing") {
    const state = await signingState(db, session.context.submissionId);
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-title text-ink">Dossier de bénévole</h1>
        <SigningFlow
          key={state.submissionId}
          initial={state}
          actions={{ sign: signDossierAction }}
          previewBase="/dossier/apercu/"
        />
      </div>
    );
  }
  const view = await dossierFormView(db, session.context);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-small font-semibold text-ink">Ton dossier de bénévole</h1>
      <DossierForm
        key={view.submissionId}
        view={view}
        actions={{
          save: saveDossierAction,
          addAttachment: addDossierAttachmentAction,
          removeAttachment: removeDossierAttachmentAction,
          submit: submitDossierAction,
        }}
      />
    </div>
  );
}
