import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { trainingDates } from "@/server/services/trainingDates";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { knownDates } from "../../dateText";
import { proposeHref } from "../../proposeHref";
import { FormationsHeader } from "../FormationsHeader";
import { RegisterBoard } from "../../RegisterBoard";
import { RegisterForm } from "../../RegisterForm";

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
              {group.people.some((p) => !p.blocked) && (
                <Button asChild variant="outline" className="mt-2 self-start">
                  <Link
                    href={proposeHref(group.code)}
                    aria-label={`Proposer des dates, ${group.code}`}
                  >
                    <Mail aria-hidden="true" className="size-4" /> Proposer des dates
                  </Link>
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <RegisterForm group={group} dates={knownDates(upcoming, group.referenceId, today)} />
            </CardContent>
          </Card>
        ))}
      </RegisterBoard>
    </>
  );
}
