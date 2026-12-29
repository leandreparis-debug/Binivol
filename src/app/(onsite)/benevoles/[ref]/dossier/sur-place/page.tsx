import type { Metadata } from "next";
import Link from "next/link";
import { Smartphone } from "lucide-react";
import { DossierForm, DossierSubmitted } from "@/components/dossier/DossierForm";
import { SigningFlow } from "@/components/signature/SigningFlow";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { getDb } from "@/server/db";
import { requireDossierPage } from "@/server/dossier/page";
import { signingState } from "@/server/dossier/signing";
import { dossierStatus, submissionToSign } from "@/server/dossier/store";
import { dossierFormView, onSiteContext } from "@/server/services/dossierForm";
import { dossierPerson } from "@/server/services/dossiers";
import {
  addOnSiteAttachmentAction,
  removeOnSiteAttachmentAction,
  signOnSiteAction,
  saveOnSiteDossierAction,
  submitOnSiteDossierAction,
  suggestOnSiteAddressAction,
} from "@/app/(app)/benevoles/[ref]/dossierActions";
import { personHref } from "@/lib/personTabs";

export const metadata: Metadata = {
  title: "Dossier sur place",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * On-site mode: the candidate fills the dossier on the responsible's device,
 * through the ON_SITE link opened from the Intégration tab.
 */
export default async function OnSitePage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const { personId, actor } = await requireDossierPage(ref);
  const db = getDb();
  const person = await dossierPerson(db, personId);
  const exitHref = personHref(person.ref, "arrivee");
  const context = await onSiteContext(db, personId);
  const banner = (
    <div
      className="flex flex-col gap-3 rounded-card bg-surface p-4 card-edge"
      role="region"
      aria-label="Mode sur place"
    >
      <div className="flex items-center justify-between gap-2">
        <Chip tone="warn" icon={<Smartphone />}>
          Mode sur place
        </Chip>
        <span className="text-small text-muted">{person.firstName}</span>
      </div>
      <Button asChild variant="outline" size="lg">
        <Link href={exitHref}>Rendre l&apos;appareil au responsable</Link>
      </Button>
    </div>
  );
  const toSign = context ? null : await submissionToSign(db, personId);
  if (toSign) {
    const state = await signingState(db, toSign.submissionId);
    return (
      <div className="flex flex-col gap-4">
        {banner}
        <h1 className="text-title text-ink">Signature du dossier</h1>
        <SigningFlow
          key={state.submissionId}
          initial={state}
          actions={{ sign: signOnSiteAction }}
          previewBase={`/benevoles/${person.ref}/dossier/apercu/`}
          onSite={{ personId, responsibleName: actor.name, exitHref }}
        />
      </div>
    );
  }
  if (!context) {
    const status = await dossierStatus(db, personId);
    // « submitted » also covers a dossier already signed: nothing is left to do then.
    const signed =
      status.submissionId !== null &&
      status.state === "submitted" &&
      (await signingState(db, status.submissionId)).status !== "SUBMITTED";
    return (
      <div className="flex flex-col gap-4">
        {banner}
        {status.state === "submitted" ? (
          <DossierSubmitted
            exitHref={exitHref}
            signed={signed}
            previewBase={`/benevoles/${person.ref}/dossier/apercu/`}
          />
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h1 className="text-title text-ink">Le mode sur place n&apos;est pas ouvert</h1>
              <p className="text-body text-ink-2">
                Ouvre-le depuis « Arrivée », dans l&apos;onglet Dossier de la fiche (« Remplir sur
                place »).
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }
  const view = await dossierFormView(db, context);
  return (
    <div className="flex flex-col gap-4">
      {banner}
      <h1 className="text-small font-semibold text-ink">Dossier de bénévole</h1>
      <DossierForm
        key={view.submissionId}
        view={view}
        personId={personId}
        exitHref={exitHref}
        actions={{
          save: saveOnSiteDossierAction,
          addAttachment: addOnSiteAttachmentAction,
          removeAttachment: removeOnSiteAttachmentAction,
          submit: submitOnSiteDossierAction,
          suggestAddress: suggestOnSiteAddressAction,
        }}
      />
    </div>
  );
}
