import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { formatDate, toParisDay } from "@/lib/dates";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { trainingDates } from "@/server/services/trainingDates";
import { entryCandidates, sessionDetail } from "@/server/services/trainings";
import { CancelDateDialog, EditDateDialog } from "../../../DateForms";
import { isPending, lastDayOf, resultText } from "../../../DateList";
import { comesBack, isoDay, periodText, registeredText } from "../../../dateText";
import { CancelDialog, GroupEntryForm, ResultsForm } from "../../../TrainingForms";
import { ValidateTraining } from "../../../ValidateTraining";
import { UrgenceSummary } from "../../UrgenceSummary";

export const metadata: Metadata = { title: "Date de formation" };
export const dynamic = "force-dynamic";

/** One date of a training: its people, their results, and what may change. */
export default async function DatePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("trainingSession.manage");
  const { id } = await params;
  if (!/^[a-z0-9_]{5,40}$/i.test(id)) notFound();
  const db = getDb();
  const today = toParisDay();
  const [date, candidates, dates] = await Promise.all([
    sessionDetail(db, actor, id),
    entryCandidates(db, actor, today),
    trainingDates(db, actor, today),
  ]);
  if (!date) notFound();

  const attached = date.lines.map((l) => ({
    id: l.id,
    ref: l.ref,
    name: `${l.firstName} ${l.lastName}`,
    result: l.result,
    cancelled: l.cancelledAt !== null,
  }));
  // Imported lines of this day join the date at its first change: they are shown already.
  const known = new Set(attached.map((l) => l.id));
  const imported = [...dates.toEnter, ...dates.upcoming, ...dates.past]
    .filter((row) => row.sessionId === date.id)
    .flatMap((row) => row.people)
    .filter((p) => !known.has(p.recordId))
    .map((p) => ({ id: p.recordId, ref: p.ref, name: p.name, result: p.result, cancelled: false }));
  const lines = [...attached, ...imported];
  const live = lines.filter((l) => !l.cancelled);
  const registered = live.filter((l) => l.result === "REGISTERED").length;
  const entered = live.some((l) => !isPending(l.result));
  const toConfirm = live.some((l) => l.result === "TO_CONFIRM");

  const last = lastDayOf(date);
  const over = last.getTime() < today.getTime();
  const dayCame = date.startDate.getTime() <= today.getTime();
  const back = comesBack(date.startDate, today);
  const label = `${date.code} du ${formatDate(date.startDate)}`;
  const present = new Set(live.map((l) => l.ref));
  return (
    <>
      <BackLink href="/formations">Inscriptions</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1 text-body text-ink">
          <h1 className="text-title text-ink sm:text-display">
            {date.code} — {date.label}
          </h1>
          <p>{[periodText(date), date.place].filter(Boolean).join(", ")}</p>
          <p>{registeredText(live.length)}</p>
          {date.pegassUrl && (
            <a
              href={date.pegassUrl}
              className="inline-flex min-h-11 w-max items-center text-ink underline focus-ring"
              rel="noopener noreferrer"
              target="_blank"
            >
              Voir dans Pegass
            </a>
          )}
          {date.cancelledAt && (
            <p className="w-fit rounded-inner bg-danger-soft px-3 py-2 font-semibold text-ink">
              {`Date annulée${date.cancelReason ? ` : ${date.cancelReason}` : ""}`}
            </p>
          )}
        </div>
        <UrgenceSummary />
      </div>

      {date.cancelledAt ? (
        registered > 0 && (
          <div>
            <CancelDateDialog
              sessionId={date.id}
              label={label}
              count={registered}
              comesBack={back}
              cancelled={{ reason: date.cancelReason }}
            />
          </div>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <EditDateDialog
            date={{
              id: date.id,
              startDate: isoDay(date.startDate),
              endDate: date.endDate ? isoDay(date.endDate) : "",
              place: date.place ?? "",
              pegassUrl: date.pegassUrl ?? "",
            }}
            dayLocked={entered || toConfirm}
          />
          {entered ? (
            <p className="text-small text-ink">
              Un résultat est déjà saisi. Cette date ne peut plus être annulée.
            </p>
          ) : toConfirm ? (
            <p className="text-small text-ink">
              Un résultat est à confirmer. Saisis-le avant d'annuler cette date.
            </p>
          ) : (
            <CancelDateDialog
              sessionId={date.id}
              label={label}
              count={registered}
              comesBack={back}
            />
          )}
        </div>
      )}

      <Card
        role="group"
        aria-label="Inscrits et résultats"
        tabIndex={-1}
        data-people-list=""
        className="focus-ring"
      >
        <CardHeader>
          <CardTitle as="h2">Inscrits et résultats</CardTitle>
        </CardHeader>
        <CardContent>
          {lines.length === 0 ? (
            <p>Personne n'est inscrit.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {lines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="flex flex-col">
                    <Link
                      href={`/benevoles/${l.ref}?onglet=formations`}
                      className="rounded-inner text-ink underline-offset-4 focus-ring hover:underline"
                    >
                      {l.name}
                    </Link>
                    <span className="text-small text-ink">
                      {l.cancelled ? "Inscription annulée" : resultText(l.result, over)}
                    </span>
                  </span>
                  {!l.cancelled && !date.cancelledAt && (
                    <span className="flex flex-wrap items-center gap-2">
                      {isPending(l.result) && (
                        <ValidateTraining
                          recordId={l.id}
                          code={date.code}
                          name={l.name}
                          day={isoDay(last)}
                          today={isoDay(today)}
                          comesBack={back}
                        />
                      )}
                      <CancelDialog id={l.id} what="record" label={`${date.code} de ${l.name}`} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {!date.cancelledAt && live.length > 0 && (dayCame || entered || toConfirm) && (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Saisir plusieurs résultats</CardTitle>
          </CardHeader>
          <CardContent>
            <ResultsForm
              lines={live.map(({ id, name, result }) => ({ id, name, result }))}
              day={isoDay(last)}
              today={isoDay(today)}
            />
          </CardContent>
        </Card>
      )}
      {!date.cancelledAt && (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Inscrire des personnes</CardTitle>
          </CardHeader>
          <CardContent>
            <GroupEntryForm
              trainings={[]}
              fixedTraining={{ id: date.referenceId, code: date.code, label: date.label }}
              people={candidates.filter((p) => !present.has(p.ref))}
              sessionId={date.id}
              date={{ last: isoDay(last), today: isoDay(today), dayCame }}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
