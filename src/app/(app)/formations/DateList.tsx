import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { TrainingResult } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/dates";
import { TRAINING_RESULT_LABELS } from "@/lib/labels";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import { OpenDateButton } from "./DateForms";
import { comesBack, isoDay, periodText, registeredText } from "./dateText";
import { ValidateTraining } from "./ValidateTraining";

export const isPending = (result: TrainingResult) =>
  result === "REGISTERED" || result === "TO_CONFIRM";

/** The day a training ends: the one proposed as its obtention date. */
export const lastDayOf = (date: { startDate: Date; endDate: Date | null }) =>
  date.endDate ?? date.startDate;

/** What is known of the result: « Résultat à saisir » once the training is over. */
export const resultText = (result: TrainingResult, over: boolean) =>
  result === "REGISTERED" && over ? "Résultat à saisir" : TRAINING_RESULT_LABELS[result];

/** A block of `/formations`: training, day, place, then the people with « Valider ». */
export function DateList({
  title,
  rows,
  empty,
  today,
  folded = false,
}: {
  title: string;
  rows: TrainingDateRow[];
  empty: string;
  today: Date;
  /** The names are behind « Voir les inscrits ». */
  folded?: boolean;
}) {
  return (
    <section
      aria-label={title}
      tabIndex={-1}
      data-people-list=""
      className="rounded-card focus-ring"
    >
      <Card>
        <CardHeader>
          <CardTitle as="h2">{title}</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p>{empty}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {rows.map((row) => (
                <DateItem
                  key={row.sessionId ?? `${row.referenceId}-${isoDay(row.startDate)}`}
                  row={row}
                  today={today}
                  folded={folded}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function DateItem({ row, today, folded }: { row: TrainingDateRow; today: Date; folded: boolean }) {
  const title = `${row.code} — ${row.label}`;
  const people = <DatePeople row={row} today={today} />;
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          {row.sessionId ? (
            <Link
              href={`/formations/sessions/${row.sessionId}`}
              className="inline-flex min-h-11 w-fit items-center rounded-inner font-semibold text-ink underline underline-offset-4 focus-ring"
            >
              {title}
            </Link>
          ) : (
            <span className="font-semibold text-ink">{title}</span>
          )}
          <span className="text-small text-ink">
            {[periodText(row), row.place].filter(Boolean).join(", ")}
          </span>
          <span className="text-small text-ink">{registeredText(row.people.length)}</span>
        </div>
        {row.cancelledAt && <Chip tone="danger">Date annulée</Chip>}
        {!row.sessionId && (
          <OpenDateButton
            referenceId={row.referenceId}
            day={isoDay(row.startDate)}
            place={row.place}
            label={`${row.code} du ${formatDate(row.startDate)}`}
          />
        )}
      </div>
      {row.cancelledAt && row.people.some((p) => p.result === "REGISTERED") && (
        <p className="text-small text-ink">
          Des personnes sont encore inscrites à cette date annulée. Ouvre-la pour les retirer.
        </p>
      )}
      {row.people.length > 0 &&
        (folded ? (
          <details>
            <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-inner text-small font-semibold text-ink underline underline-offset-4 focus-ring">
              Voir les inscrits
            </summary>
            {people}
          </details>
        ) : (
          people
        ))}
    </li>
  );
}

function DatePeople({ row, today }: { row: TrainingDateRow; today: Date }) {
  const last = lastDayOf(row);
  return (
    <ul className="flex flex-col gap-1">
      {row.people.map((p) => (
        <li key={p.recordId} className="flex min-h-11 flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-col">
            <Link
              href={`/benevoles/${p.ref}?onglet=formations`}
              className="w-fit rounded-inner text-ink underline-offset-4 focus-ring hover:underline"
            >
              {p.name}
            </Link>
            <span className="text-small text-ink">
              {resultText(p.result, last.getTime() < today.getTime())}
            </span>
          </span>
          {!row.cancelledAt && isPending(p.result) && (
            <ValidateTraining
              recordId={p.recordId}
              code={row.code}
              name={p.name}
              day={isoDay(last)}
              today={isoDay(today)}
              comesBack={comesBack(row.startDate, today)}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
