import type { Metadata } from "next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { REFERENCE_CATEGORY_LABELS } from "@/lib/labels";
import { referenceFacts } from "@/lib/referenceFacts";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { referenceOptions } from "@/server/services/trainings";
import { FormationsHeader } from "../FormationsHeader";
import { AddTrainingDialog, ReferenceEditor } from "../../TeamTools";

export const metadata: Metadata = { title: "Référentiel des formations" };
export const dynamic = "force-dynamic";

/** The reference list: validity, prerequisites, minors, managedBy. Trainings can be added. */
export default async function ReferencePage() {
  await requirePageAccess("reference.manage");
  const items = await referenceOptions(getDb(), { includeInactive: true });
  return (
    <>
      <FormationsHeader />
      <AddTrainingDialog all={items} />
      {(["TRAINING", "FUNCTION"] as const).map((kind) => (
        <Card key={kind}>
          <CardHeader>
            <CardTitle as="h2">{kind === "TRAINING" ? "Formations" : "Fonctions"}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-line">
              {items
                .filter((i) => i.kind === kind)
                .map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="text-body text-ink">
                        {i.code} — {i.label}
                      </span>
                      <span className="flex flex-wrap gap-x-3 text-small text-ink-2">
                        {[REFERENCE_CATEGORY_LABELS[i.category], ...referenceFacts(i)].map(
                          (fact) => (
                            <span key={fact}>{fact}</span>
                          ),
                        )}
                      </span>
                    </span>
                    <ReferenceEditor item={i} all={items} />
                  </li>
                ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </>
  );
}
