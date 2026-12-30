import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { chosenMark } from "@/components/ui/Chosen";
import { Chip } from "@/components/ui/Chip";
import { cn } from "@/lib/cn";
import { dateKey, type DatesQuery, type DatesView, formationsHref } from "@/lib/trainingAddresses";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import { isPending, periodInWords, registeredText } from "./dateText";
import { DATES_TITLE } from "./dateFocus";
import { PastDates } from "./PastDates";

export interface TrainingDates {
  toEnter: TrainingDateRow[];
  upcoming: TrainingDateRow[];
  past: TrainingDateRow[];
}

const VIEWS: Record<DatesView, { title: string; empty: string }> = {
  toEnter: { title: "Résultats à saisir", empty: "Aucun résultat à saisir." },
  upcoming: {
    title: "Dates à venir",
    empty: "Aucune date à venir. Ajoute une date pour inscrire quelqu'un.",
  },
};
const EVERYTHING = {
  title: "Toutes les dates",
  empty: "Aucune date pour l'instant. Ajoute une date pour inscrire quelqu'un.",
};

/** Cancelled by the old version: its people are still registered, somebody has to take them off. */
export const holdsPeople = (row: TrainingDateRow) =>
  row.cancelledAt !== null &&
  [...row.people, ...row.archived].some((p) => p.result === "REGISTERED");

/** The dates in the order of the list: what waits for something, what comes, the rest folded. */
export function datesShown(
  { toEnter, upcoming, past }: TrainingDates,
  view: DatesView | null,
): { rows: TrainingDateRow[]; folded: TrainingDateRow[] } {
  if (view) return { rows: { toEnter, upcoming }[view], folded: [] };
  return {
    rows: [...toEnter, ...past.filter(holdsPeople), ...upcoming],
    folded: past.filter((row) => !holdsPeople(row)),
  };
}

/** The dates, one row each: a row shows the people of its date beside the list. */
export function DateList({
  dates,
  query,
  chosen,
  shown,
  today,
  action,
}: {
  dates: TrainingDates;
  query: DatesQuery;
  /** Key of the date in the address, once found. */
  chosen: string | null;
  /** Key of the date beside the list: the chosen one, or the first. */
  shown: string | null;
  today: Date;
  /** « Ajouter une date ». */
  action: React.ReactNode;
}) {
  const { rows, folded } = datesShown(dates, query.view);
  const { title, empty } = query.view ? VIEWS[query.view] : EVERYTHING;
  const list = (some: TrainingDateRow[]) => (
    <ul className="-mx-3 flex flex-col divide-y divide-line border-y border-line">
      {some.map((row) => {
        const key = dateKey(row);
        return (
          <DateItem
            key={key}
            {...{ row, today }}
            query={{ ...query, date: key }}
            chosen={key === chosen}
            shown={key === shown}
          />
        );
      })}
    </ul>
  );
  return (
    <section aria-labelledby={DATES_TITLE} className="min-w-0">
      <Card>
        <CardHeader className="items-center">
          <CardTitle id={DATES_TITLE} tabIndex={-1} className="rounded-inner focus-ring">
            {title}
          </CardTitle>
          {action}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {rows.length > 0 ? list(rows) : <p>{empty}</p>}
          {folded.length > 0 && (
            <PastDates
              count={folded.length}
              holdsChosen={folded.some((row) => dateKey(row) === chosen)}
            >
              {list(folded)}
            </PastDates>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function DateItem({
  row,
  query,
  chosen,
  shown,
  today,
}: {
  row: TrainingDateRow;
  query: DatesQuery;
  chosen: boolean;
  shown: boolean;
  today: Date;
}) {
  return (
    <li className="py-1">
      <Link
        data-date-key={dateKey(row)}
        href={formationsHref(query)}
        scroll={false}
        aria-current={chosen ? "true" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-2 rounded-inner px-3 py-2.5 text-ink focus-ring hover:bg-veil",
          chosen && [chosenMark, "bg-band font-normal"],
          // Shown without a choice: only beside the list, so not on a phone.
          shown && "lg:bg-band lg:inset-ring lg:inset-ring-ink",
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col text-small wrap-anywhere">
          <span>
            <span className={cn("text-body", chosen ? "font-bold" : "font-semibold")}>
              {row.code}
            </span>{" "}
            {row.label}
          </span>
          <span>{periodInWords(row, today)}</span>
          {row.place && <span>{row.place}</span>}
        </span>
        <State row={row} today={today} />
        <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
      </Link>
    </li>
  );
}

/** What waits, in words; otherwise how many people. */
function State({ row, today }: { row: TrainingDateRow; today: Date }) {
  if (row.cancelledAt)
    return <Chip tone="danger">{holdsPeople(row) ? "Inscrits à retirer" : "Date annulée"}</Chip>;
  const over = (row.endDate ?? row.startDate).getTime() < today.getTime();
  const missing = row.people.filter((p) => isPending(p.result)).length;
  if (over && missing > 0)
    return <Chip tone="danger">{`Résultat${missing > 1 ? "s" : ""} à saisir`}</Chip>;
  return (
    <Chip className="border border-action bg-surface">{registeredText(row.people.length)}</Chip>
  );
}
