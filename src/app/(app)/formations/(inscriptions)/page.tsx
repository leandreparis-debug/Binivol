import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDate, toParisDay } from "@/lib/dates";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listRecentEnrolments, type RecentEnrolment } from "@/server/services/dlusDashboard";
import { PSE_CODES, pseGate } from "@/server/services/trainees";
import { trainingDates } from "@/server/services/trainingDates";
import { entryCandidates, referenceOptions } from "@/server/services/trainings";
import { personHref } from "@/lib/personTabs";
import { AddDateDialog } from "../DateForms";
import { DateList } from "../DateList";
import { withPseMissing } from "../dateText";
import { FormationsHeader } from "./FormationsHeader";

export const metadata: Metadata = { title: "Inscriptions" };
export const dynamic = "force-dynamic";

const ENROLMENT_KEY = {
  REGISTERED: "enrol-registered",
  CONFIRMED: "enrol-confirmed",
} as const;

/** « Inscriptions récentes » (« Tout voir » of the figures): date, person, training, status. */
function RecentEnrolments({ rows }: { rows: RecentEnrolment[] }) {
  return (
    <section aria-label="Inscriptions récentes">
      <Card>
        <CardHeader>
          <CardTitle as="h2">Inscriptions récentes</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p>Aucune inscription.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line" data-testid="recent-enrolments">
              {rows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    {e.person.ref ? (
                      <Link
                        href={personHref(e.person.ref)}
                        className="relative w-fit rounded-inner font-medium text-ink underline-offset-4 focus-ring after:absolute after:inset-x-0 after:-inset-y-[11px] hover:underline"
                      >
                        {e.person.name}
                      </Link>
                    ) : (
                      <span className="font-medium text-ink">{e.person.name}</span>
                    )}
                    <span className="text-small text-ink">
                      {`${e.training}, inscrit le ${formatDate(e.at)}${
                        e.sessionDate ? `, pour le ${formatDate(e.sessionDate)}` : ""
                      }`}
                    </span>
                  </span>
                  <StatusDot status={ENROLMENT_KEY[e.status]} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** « Inscriptions »: the known dates, the people registered, the results to enter. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("trainingSession.manage");
  const db = getDb();
  const today = toParisDay();
  const recent = (await searchParams).inscriptions === "recentes";
  const [dates, trainings, candidates, enrolments] = await Promise.all([
    trainingDates(db, actor, today),
    referenceOptions(db, { kind: "TRAINING" }),
    entryCandidates(db, actor, today),
    recent ? listRecentEnrolments(db, actor) : null,
  ]);
  const blocks = await pseGate(
    db,
    candidates.people.map((p) => p.id),
    today,
  );
  return (
    <>
      <FormationsHeader />
      {enrolments && <RecentEnrolments rows={enrolments} />}
      <AddDateDialog
        trainings={trainings.map((t) => ({
          id: t.id,
          code: t.code,
          label: t.label,
          pse: PSE_CODES.includes(t.code),
        }))}
        people={withPseMissing(candidates.people, blocks)}
        limitReached={candidates.limitReached}
      />
      <DateList
        title="Résultats à saisir"
        rows={dates.toEnter}
        empty="Aucun résultat à saisir."
        today={today}
      />
      <DateList
        title="Dates à venir"
        rows={dates.upcoming}
        empty="Aucune date à venir. Ajoute une date pour inscrire quelqu'un."
        today={today}
      />
      <DateList
        title="Dates passées ou annulées"
        rows={dates.past}
        empty="Aucune date passée."
        today={today}
        folded
      />
    </>
  );
}
