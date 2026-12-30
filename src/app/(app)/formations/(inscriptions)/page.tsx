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
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { entryCandidates, referenceOptions } from "@/server/services/trainings";
import { personHref } from "@/lib/personTabs";
import type { Query } from "@/lib/todayAddresses";
import { dateKey, formationsHref, parseDatesQuery } from "@/lib/trainingAddresses";
import { AddDateDialog } from "../DateForms";
import { DateDetail } from "../DateDetail";
import { DateList, datesShown } from "../DateList";
import { DatePanel } from "../DatePanel";
import { withPseMissing } from "../dateText";
import { DateCards } from "./DateCards";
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

/**
 * « Inscriptions »: three counters, then the known dates beside the people of
 * the chosen one (`?date=`). Without a choice, the first date of the list is
 * shown: the one that waits for something.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("trainingSession.manage");
  const db = getDb();
  const today = toParisDay();
  const query = parseDatesQuery(await searchParams);
  const [dates, trainings, candidates, enrolments, needs] = await Promise.all([
    trainingDates(db, actor, today),
    referenceOptions(db, { kind: "TRAINING" }),
    entryCandidates(db, actor, today),
    query.recent ? listRecentEnrolments(db, actor) : null,
    loadTrainingNeeds(db, actor, today),
  ]);
  const blocks = await pseGate(
    db,
    candidates.people.map((p) => p.id),
    today,
  );
  const all = [...dates.toEnter, ...dates.upcoming, ...dates.past];
  const asked =
    query.date === null
      ? undefined
      : (all.find((row) => dateKey(row) === query.date) ??
        // An imported day that got its page since.
        all.find((row) => dateKey({ ...row, sessionId: null }) === query.date));
  const { rows, folded } = datesShown(dates, query.view);
  const row = query.date === null ? (rows[0] ?? folded[0]) : asked;
  const chosen = asked ? dateKey(asked) : null;
  const people = withPseMissing(candidates.people, blocks);
  const rowKey = row ? dateKey(row) : query.date;
  const shown =
    rowKey === null
      ? null
      : {
          id: query.date ?? rowKey,
          rowKey,
          title: row?.code ?? "Date introuvable",
          label: row?.label,
          href: formationsHref({ ...query, date: rowKey }),
        };
  return (
    <>
      <FormationsHeader />
      <DateCards
        counts={{
          toEnter: dates.toEnter.length,
          upcoming: dates.upcoming.length,
          waiting: new Set(needs.flatMap((group) => group.people.map((p) => p.personId))).size,
        }}
        query={query}
      />
      {enrolments && <RecentEnrolments rows={enrolments} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <DateList
          dates={dates}
          query={query}
          chosen={chosen}
          shown={row ? dateKey(row) : null}
          today={today}
          action={
            <AddDateDialog
              trainings={trainings.map((t) => ({
                id: t.id,
                code: t.code,
                label: t.label,
                pse: PSE_CODES.includes(t.code),
              }))}
              people={people}
              limitReached={candidates.limitReached}
            />
          }
        />
        <DatePanel
          shown={shown}
          chosen={query.date !== null}
          backHref={formationsHref({ ...query, date: null })}
        >
          {row ? (
            <DateDetail
              key={query.date ?? rowKey}
              row={row}
              today={today}
              pse={PSE_CODES.includes(row.code)}
              candidates={{ needs, people, limitReached: candidates.limitReached }}
            />
          ) : (
            <p className="text-body text-ink">Elle n&apos;est plus dans la liste.</p>
          )}
        </DatePanel>
      </div>
    </>
  );
}
