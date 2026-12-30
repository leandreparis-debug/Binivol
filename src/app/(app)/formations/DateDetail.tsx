import Link from "next/link";
import { FolderOpen } from "lucide-react";
import { CopyEmails } from "@/components/person/CopyEmails";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { formatDate } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import type { NeedGroup } from "@/server/services/trainingNeeds";
import { CancelDateDialog, OpenDateButton } from "./DateForms";
import { holdsPeople } from "./DateList";
import {
  isoDay,
  isPending,
  lastDayOf,
  needReasonText,
  periodInWords,
  pseMissingText,
  registeredText,
  resultText,
} from "./dateText";
import type { EntryPerson } from "./formTools";
import { RegisterHere } from "./RegisterHere";
import { CancelDialog } from "./TrainingForms";
import { ValidateTraining } from "./ValidateTraining";

type Person = TrainingDateRow["people"][number];

/** Who may be registered on a date. */
export interface Candidates {
  /** « À inscrire », for every training. */
  needs: readonly NeedGroup[];
  people: readonly EntryPerson[];
  limitReached: boolean;
}

/**
 * One date: its day and place, those who wait for a result, the results,
 * folded, then what can be done: write to them, register somebody, cancel it.
 */
export function DateDetail({
  row,
  today,
  pse,
  candidates: { needs, people, limitReached },
}: {
  row: TrainingDateRow;
  today: Date;
  /** A date of the PSE. */
  pse: boolean;
  candidates: Candidates;
}) {
  const waiting = row.people.filter((p) => isPending(p.result));
  const done = row.people.filter((p) => !isPending(p.result));
  const emails = row.people.flatMap((p) => (p.email ? [p.email] : []));
  const without = row.people.length - emails.length;
  const present = row.people.map((p) => p.ref);
  // Once it is over, nobody waits for that date any more.
  const over = lastDayOf(row).getTime() < today.getTime();
  const group = over ? undefined : needs.find((g) => g.referenceId === row.referenceId);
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
        {row.cancelledAt && row.cancelReason && <p>{row.cancelReason}</p>}
        {holdsPeople(row) && (
          <p className="text-small">Des personnes sont encore inscrites à cette date annulée.</p>
        )}
      </div>
      {row.people.length === 0 && row.archived.length === 0 && <p>Personne n&apos;est inscrit.</p>}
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
      {row.archived.length > 0 && (
        <p className="text-small wrap-anywhere">
          {`Aussi sur cette date, fiche archivée : ${row.archived.map((p) => p.name).join(", ")}.`}
        </p>
      )}
      {row.people.length > 0 && (
        <div className="flex flex-col gap-1">
          <CopyEmails emails={emails} variant="soft" wide />
          {without > 0 && (
            <p className="text-small">
              {`${String(without)} personne${without > 1 ? "s" : ""} sans e-mail.`}
            </p>
          )}
        </div>
      )}
      {!row.cancelledAt && (
        <RegisterHere
          date={{
            sessionId: row.sessionId,
            referenceId: row.referenceId,
            start: isoDay(row.startDate),
          }}
          waiting={(group?.people ?? [])
            .filter((p) => !present.includes(p.ref))
            .map((p) => ({
              id: p.personId,
              name: p.name,
              why: [...p.reasons.map(needReasonText), p.blocked && pseMissingText(p.blocked)]
                .filter(Boolean)
                .join(", "),
              blocked: Boolean(p.blocked),
            }))}
          {...{ people, present, pse, limitReached }}
        />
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
          <p className="text-small">
            {!row.sessionId
              ? "Pour changer le jour ou annuler."
              : row.startDate.getTime() <= today.getTime()
                ? "Pour changer le jour ou saisir plusieurs résultats."
                : "Pour changer le jour ou le lieu."}
          </p>
        )}
      </div>
      <Cancel row={row} label={label} />
    </div>
  );
}

/** The same conditions, and the same words, as on the page of the date. */
function Cancel({ row, label }: { row: TrainingDateRow; label: string }) {
  if (!row.sessionId) return null;
  // Cancelling the date takes the archived ones too, and they do not come back.
  const held = [...row.people, ...row.archived.map((p) => ({ ...p, comesBack: false }))];
  const people = held.filter((p) => p.result === "REGISTERED");
  const common = { sessionId: row.sessionId, label, people, beside: true };
  if (row.cancelledAt)
    return (
      people.length > 0 && <CancelDateDialog {...common} cancelled={{ reason: row.cancelReason }} />
    );
  const toConfirm = held.some((p) => p.result === "TO_CONFIRM");
  if (held.some((p) => !isPending(p.result)))
    // Everything is entered: nobody thinks of cancelling it.
    return (
      (toConfirm || people.length > 0) && (
        <p className="text-small">
          Un résultat est déjà saisi. Cette date ne peut plus être annulée.
        </p>
      )
    );
  if (toConfirm)
    return (
      <p className="text-small">
        Un résultat est à confirmer. Saisis-le avant d&apos;annuler cette date.
      </p>
    );
  return (
    <div className="self-center">
      <CancelDateDialog {...common} />
    </div>
  );
}

function People({ people, row, today }: { people: Person[]; row: TrainingDateRow; today: Date }) {
  const last = lastDayOf(row);
  // Before its first day there is no result: somebody can only be taken off.
  const begun = row.startDate.getTime() <= today.getTime();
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
          {!row.cancelledAt && begun && isPending(p.result) && (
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
          {!row.cancelledAt && !begun && isPending(p.result) && (
            <CancelDialog
              id={p.recordId}
              label={`${row.code} du ${formatDate(row.startDate)}, ${p.name}`}
              seen={{ result: p.result, date: isoDay(row.startDate) }}
              remove={p.name}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
