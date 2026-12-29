import type { Metadata } from "next";
import { ListChecks } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDate, toParisDay } from "@/lib/dates";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { trainingDates } from "@/server/services/trainingDates";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { FormationsHeader } from "../FormationsHeader";
import { RegisterBoard, RegisterForm } from "../../RegisterForm";

export const metadata: Metadata = { title: "À inscrire" };
export const dynamic = "force-dynamic";

/** Who waits for which training, and why; computed on display, nothing is written. */
export default async function ToRegisterPage() {
  const actor = await requirePageAccess("trainingSession.manage");
  const db = getDb();
  const today = toParisDay();
  const [groups, { upcoming }] = await Promise.all([
    loadTrainingNeeds(db, actor),
    trainingDates(db, actor),
  ]);
  return (
    <>
      <FormationsHeader />
      <RegisterBoard>
        {groups.length === 0 && (
          <EmptyState icon={<ListChecks />} title="Personne n'attend de formation." />
        )}
        {groups.map((group) => (
          <Card key={group.referenceId}>
            <CardHeader>
              <CardTitle as="h2">
                {group.code} — {group.label}
              </CardTitle>
              <p className="text-small text-ink-2">
                {`${String(group.people.length)} personne${group.people.length > 1 ? "s" : ""}`}
              </p>
            </CardHeader>
            <CardContent>
              <RegisterForm
                group={group}
                dates={upcoming
                  .filter((d) => d.referenceId === group.referenceId)
                  .map((d) => ({
                    sessionId: d.sessionId,
                    day: d.startDate.toISOString().slice(0, 10),
                    label: [formatDate(d.startDate), d.place].filter(Boolean).join(", "),
                    started: d.startDate < today,
                  }))}
              />
            </CardContent>
          </Card>
        ))}
      </RegisterBoard>
    </>
  );
}
