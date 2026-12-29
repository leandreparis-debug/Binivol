import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { ScrollRegion } from "@/components/ui/ScrollRegion";
import { StatusDot } from "@/components/ui/StatusDot";
import type { PersonStatus } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { formatDuration, MISSION_TYPE_FILTERS } from "@/lib/missions";
import { personHref } from "@/lib/personTabs";
import { toVolunteerStatus } from "@/lib/status";
import {
  typeCountsText,
  type ActivityQuery,
  type ActivitySort,
  type PersonRow,
} from "@/server/services/activityFigures";
import { ACTIVITY_SORTS, activityHref, activityListHref } from "./query";

export const RANKING_ID = "classement";
const TITLE = "Activité par bénévole";
/** On a phone, the rest is one touch away. */
const PHONE_ROWS = 6;

const linkClasses =
  "inline-flex min-h-11 min-w-11 items-center rounded-inner text-ink underline-offset-4 focus-ring";

/** Name of a person, to her activity, with her status in words unless she is active. */
export function PersonName({
  person,
}: {
  person: { ref: string; name: string; status: PersonStatus; archived: boolean };
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-3">
      <Link
        href={personHref(person.ref, "activite")}
        className={cn(linkClasses, "font-semibold wrap-anywhere hover:underline")}
      >
        {person.name}
      </Link>
      {person.status !== "ACTIVE" && <StatusDot status={toVolunteerStatus(person.status)} />}
      {person.archived && <span className="text-small text-muted">Archivée</span>}
    </span>
  );
}

const missionCount = (n: number) => `${String(n)} mission${n > 1 ? "s" : ""}`;

/** « Par bénévole »: a table on a computer, the first cards on a phone. */
export function Ranking({ people, query }: { people: PersonRow[]; query: ActivityQuery }) {
  // Once a type is chosen, « Missions » is already the count of that type.
  const types = query.type ? [] : MISSION_TYPE_FILTERS.filter((f) => f.type !== null);
  const columns: { label: string; sort?: ActivitySort }[] = [
    { label: "Missions", sort: "missions" },
    ...types,
    { label: "Heures", sort: "heures" },
    { label: "Dernière", sort: "moins" },
  ];
  const cell = "px-1.5 text-right whitespace-nowrap tabular-nums";
  return (
    <section id={RANKING_ID} aria-labelledby="activity-ranking" className="min-w-0 scroll-mt-4">
      <Card>
        <CardHeader className="mb-3">
          <CardTitle id="activity-ranking" className="py-2">
            Par bénévole
          </CardTitle>
          <nav aria-label="Trier par" className="flex flex-wrap gap-2">
            {ACTIVITY_SORTS.map(({ tri, label }) => (
              <Link
                key={tri}
                href={activityHref({ ...query, tri })}
                scroll={false}
                aria-current={tri === query.tri ? "true" : undefined}
                className={filterClasses(tri === query.tri)}
              >
                <SteadyLabel>{label}</SteadyLabel>
              </Link>
            ))}
          </nav>
        </CardHeader>

        <ScrollRegion label={TITLE} className="-mx-1 hidden px-1 md:block">
          <table className="w-full text-body">
            <caption className="sr-only">{TITLE}</caption>
            <thead className="text-small">
              <tr>
                <th scope="col" className="py-2 pr-2 text-left font-medium">
                  Nom
                </th>
                {columns.map(({ label, sort }) => {
                  const sorted = sort === query.tri;
                  return (
                    <th
                      key={label}
                      scope="col"
                      aria-sort={
                        sorted ? (sort === "moins" ? "ascending" : "descending") : undefined
                      }
                      className={cn(cell, "py-2", sorted ? "font-bold" : "font-medium")}
                    >
                      {label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.ref} className="border-t border-line">
                  <th scope="row" className="py-1 pr-2 text-left font-normal">
                    <PersonName person={p} />
                  </th>
                  <td className={cell}>
                    <Link
                      href={activityListHref(query, "missions", { personne: p.ref })}
                      className={cn(linkClasses, "justify-end font-semibold underline")}
                    >
                      {p.tally.missions}{" "}
                      <span className="sr-only">
                        mission{p.tally.missions > 1 && "s"} de {p.name}
                      </span>
                    </Link>
                  </td>
                  {types.map(({ type, label }) => (
                    <td key={label} className={cell}>
                      {type && p.tally.byType[type]}
                    </td>
                  ))}
                  <td className={cell}>{formatDuration(p.tally.minutes)}</td>
                  <td className={cell}>{formatDate(p.last)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>

        <ul aria-label={TITLE} className="flex flex-col divide-y divide-line md:hidden">
          {people.slice(0, PHONE_ROWS).map((p) => (
            <li key={p.ref} className="py-2">
              <PersonName person={p} />
              <div className="flex flex-wrap items-center justify-between gap-x-4 text-small">
                <Link
                  href={activityListHref(query, "missions", { personne: p.ref })}
                  className={cn(linkClasses, "underline")}
                >
                  {missionCount(p.tally.missions)}, {formatDuration(p.tally.minutes)}
                </Link>
                <span>Dernière le {formatDate(p.last)}</span>
              </div>
              {!query.type && <p className="text-small">{typeCountsText(p.tally.byType)}</p>}
            </li>
          ))}
        </ul>
        {people.length > PHONE_ROWS && (
          <Link
            href={activityListHref(query, "personnes")}
            className={cn(linkClasses, "gap-2 text-small font-medium underline md:hidden")}
          >
            Voir tout le monde <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        )}
      </Card>
    </section>
  );
}
