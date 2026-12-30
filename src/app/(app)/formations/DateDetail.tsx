import Link from "next/link";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { formatDate } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import { OpenDateButton } from "./DateForms";
import { holdsPeople } from "./DateList";
import {
  isoDay,
  isPending,
  lastDayOf,
  periodInWords,
  registeredText,
  resultText,
} from "./dateText";
import { ValidateTraining } from "./ValidateTraining";

type Person = TrainingDateRow["people"][number];

/** One date: its day and place, those who wait for a result, then the results, folded. */
export function DateDetail({ row, today }: { row: TrainingDateRow; today: Date }) {
  const waiting = row.people.filter((p) => isPending(p.result));
  const done = row.people.filter((p) => !isPending(p.result));
  const label = `${row.code} du ${formatDate(row.startDate)}`;
  return (
    <div className="flex flex-col gap-4 text-body text-ink">
      <div className="flex flex-col items-start gap-2">
        <p className="wrap-anywhere">
          {[periodInWords(row, today), row.place].filter(Boolean).join(", ")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Chip>{registeredText(row.people.length)}</Chip>
          {row.cancelledAt && <Chip tone="danger">Date annulée</Chip>}
        </div>
        {holdsPeople(row) && (
          <p className="text-small">
            Des personnes sont encore inscrites à cette date annulée. Ouvre-la pour les retirer.
          </p>
        )}
      </div>
      {row.people.length === 0 && <p>Personne n&apos;est inscrit.</p>}
      {waiting.length > 0 && <People people={waiting} {...{ row, today }} />}
      {done.length > 0 && (
        // Nobody waits any more: the results are what there is to see.
        <details open={waiting.length === 0}>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-inner text-small font-semibold underline underline-offset-4 focus-ring">
            {`${String(done.length)} résultat${done.length > 1 ? "s saisis" : " saisi"}`}
          </summary>
          <People people={done} {...{ row, today }} />
        </details>
      )}
      <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
        {row.sessionId ? (
          <Button asChild variant="soft">
            <Link
              href={`/formations/sessions/${row.sessionId}`}
              aria-label={`Ouvrir cette date, ${label}`}
            >
              <FolderOpen aria-hidden="true" className="size-5" />
              Ouvrir cette date
            </Link>
          </Button>
        ) : (
          <OpenDateButton
            referenceId={row.referenceId}
            day={isoDay(row.startDate)}
            place={row.place}
            label={label}
          />
        )}
        {!row.cancelledAt && (
          <p className="text-small">Pour inscrire quelqu&apos;un, changer le jour ou annuler.</p>
        )}
      </div>
    </div>
  );
}

function People({ people, row, today }: { people: Person[]; row: TrainingDateRow; today: Date }) {
  const last = lastDayOf(row);
  return (
    <ul className="flex flex-col divide-y divide-line border-y border-line">
      {people.map((p) => (
        <li key={p.recordId} className="flex items-center justify-between gap-3 py-2">
          <span className="flex min-h-11 min-w-0 flex-col justify-center">
            <Link
              href={personHref(p.ref, "formations")}
              className="relative w-fit rounded-inner font-semibold wrap-anywhere underline-offset-4 focus-ring after:absolute after:inset-x-0 after:-inset-y-[11px] hover:underline"
            >
              {p.name}
            </Link>
            <span className="text-small">
              {resultText(p.result, last.getTime() < today.getTime())}
            </span>
          </span>
          {!row.cancelledAt && isPending(p.result) && (
            <ValidateTraining
              recordId={p.recordId}
              code={row.code}
              name={p.name}
              start={isoDay(row.startDate)}
              day={isoDay(last)}
              today={isoDay(today)}
              comesBack={p.comesBackAfterMiss}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
