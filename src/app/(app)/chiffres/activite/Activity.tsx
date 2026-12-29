import Link from "next/link";
import {
  CalendarHeart,
  ChevronRight,
  Clock,
  Ellipsis,
  Heart,
  RefreshCw,
  Siren,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { EmptyState } from "@/components/ui/EmptyState";
import { MonthChart, type MonthPattern } from "@/components/ui/MonthChart";
import { StatCard, type StatCardIconTone } from "@/components/ui/StatCard";
import type { MissionType } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/dates";
import { MISSION_TYPE_FILTERS } from "@/lib/missions";
import {
  ACTIVITY_BANDS,
  type ActivityFigures,
  type ActivityQuery,
} from "@/server/services/activityFigures";
import { PeriodFilter } from "../PeriodFilter";
import { activityHref, activityListHref, typeListHref } from "./query";
import { Ranking, RANKING_ID } from "./Ranking";

const TYPES = MISSION_TYPE_FILTERS.flatMap(({ type, label }) => (type ? [{ type, label }] : []));

const TYPE_MARKS: Record<
  MissionType,
  { Icon: LucideIcon; tone: StatCardIconTone; pattern: MonthPattern }
> = {
  POSTE: { Icon: Heart, tone: "green", pattern: "solid" },
  RESEAU: { Icon: RefreshCw, tone: "lilac", pattern: "green" },
  URGENCE: { Icon: Siren, tone: "sky", pattern: "hatched" },
  AUTRE: { Icon: Ellipsis, tone: "yellow", pattern: "dotted" },
};

const oneDecimal = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
/** In French, the plural starts at 2. */
const s = (n: number) => (n >= 2 ? "s" : "");

function CardLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="block h-full hover-lift rounded-card focus-ring">
      {children}
    </Link>
  );
}

function Cards({ data, query }: { data: ActivityFigures; query: ActivityQuery }) {
  const only = TYPES.find((t) => t.type === query.type);
  const hours = (
    <StatCard
      className="h-full"
      variant="highlight"
      label="Heures"
      value={Math.round(data.selected.minutes / 60).toLocaleString("fr-FR")}
      icon={<Clock />}
      iconTone="green"
      footer="données par tous"
      extra={only && `${only.label} seulement`}
    />
  );
  const idle = { className: "h-full", label: "Sans mission", icon: <UserX /> } as const;
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {TYPES.map(({ type, label }) => {
        const { Icon, tone } = TYPE_MARKS[type];
        return (
          <li key={type}>
            <CardLink href={typeListHref(query, type)}>
              <StatCard
                className="h-full"
                label={label}
                value={data.cards[type].toLocaleString("fr-FR")}
                icon={<Icon />}
                iconTone={tone}
              />
            </CardLink>
          </li>
        );
      })}
      <li>
        {data.people.length === 0 ? (
          hours
        ) : (
          <CardLink href={`${activityHref({ ...query, tri: "heures" })}#${RANKING_ID}`}>
            {hours}
          </CardLink>
        )}
      </li>
      <li>
        {data.idle === null ? (
          <StatCard
            {...idle}
            iconTone="salmon"
            value={<span className="text-section">Trop tôt</span>}
            footer={data.idleFrom ? `à partir du ${formatDate(data.idleFrom)}` : undefined}
          />
        ) : (
          <CardLink href={activityListHref(query, "sans-mission")}>
            <StatCard {...idle} iconTone="salmon" value={data.idle} footer="depuis 6 mois" />
          </CardLink>
        )}
      </li>
    </ul>
  );
}

function Months({ data, query }: { data: ActivityFigures; query: ActivityQuery }) {
  const shown = query.type ? TYPES.filter((t) => t.type === query.type) : TYPES;
  const [only] = shown;
  const subject = !query.type || !only ? "Missions" : only.label;
  return (
    <Card>
      <MonthChart
        title={`${subject === "Autres" ? "Autres missions" : subject} par mois`}
        unit={["mission", "missions"]}
        series={shown.map((t) => t.label)}
        patterns={shown.map((t) => TYPE_MARKS[t.type].pattern)}
        months={data.months.map((m) => ({
          label: m.label,
          current: m.current,
          values: shown.map((t) => m.byType[t.type]),
          href: activityListHref(query, "missions", { mois: m.month }),
        }))}
      />
    </Card>
  );
}

/** Active people by number of missions: one bar per band, each one opens its people. */
function Spread({ data, query }: { data: ActivityFigures; query: ActivityQuery }) {
  // Rounded first: 1.96 reads « 2 missions ».
  const average = data.average === null ? null : Math.round(data.average * 10) / 10;
  const max = Math.max(1, ...data.spread.map((b) => b.count));
  return (
    <section aria-labelledby="activity-spread">
      <Card>
        <CardTitle id="activity-spread">Qui porte l&apos;activité ?</CardTitle>
        <p className="mt-1 text-body">
          {average !== null &&
            `En moyenne ${oneDecimal(average)} mission${s(average)} par personne active.`}
          {data.topShare !== null &&
            ` Les 3 plus présents en font ${String(Math.round(data.topShare * 100))}\u00a0%.`}
        </p>
        <p aria-hidden="true" className="mt-3 flex justify-between pr-7 text-small text-muted">
          <span>Missions</span>
          <span>Personnes actives</span>
        </p>
        <ul>
          {data.spread.map(({ label, count }, i) => (
            <li key={label}>
              <Link
                href={activityListHref(query, "personnes", { tranche: ACTIVITY_BANDS[i]?.param })}
                className="grid min-h-11 grid-cols-[4.5rem_1fr_2rem_1rem] items-center gap-3 rounded-inner text-small focus-ring hover:underline"
              >
                <span>
                  {label} <span className="sr-only">mission{i > 0 && "s"} :</span>
                </span>{" "}
                <span className="h-4 overflow-hidden rounded-bar bg-veil">
                  <span
                    className="block h-full origin-left animate-grow-x rounded-bar bg-ink"
                    style={{ width: `${String((count / max) * 100)}%` }}
                  />
                </span>
                <span className="text-right font-semibold tabular-nums">
                  {count} <span className="sr-only">personne{s(count)}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function OtherFigures({ data, query }: { data: ActivityFigures; query: ActivityQuery }) {
  const rows = [
    { label: "Bénévoles venus", value: data.people.length, voir: "personnes" },
    {
      label: "Personnes par mission",
      value: data.perMission === null ? null : oneDecimal(data.perMission),
      voir: "missions",
    },
    { label: "Absences", value: data.absences, voir: "absences" },
    { label: "Stagiaires sur un poste", value: data.trainees, voir: "stagiaires" },
  ] as const;
  return (
    <section aria-labelledby="activity-others">
      <Card>
        <CardTitle id="activity-others">En plus</CardTitle>
        <ul className="mt-1 flex flex-col divide-y divide-line">
          {rows.map(
            ({ label, value, voir }) =>
              value !== null && (
                <li key={label}>
                  <Link
                    href={activityListHref(query, voir)}
                    className="flex min-h-11 items-center justify-between gap-4 rounded-inner text-body focus-ring hover:underline"
                  >
                    <span>{label}</span>{" "}
                    <span className="inline-flex items-center gap-3 font-semibold tabular-nums">
                      {value} <ChevronRight aria-hidden="true" className="size-4" />
                    </span>
                  </Link>
                </li>
              ),
          )}
        </ul>
      </Card>
    </section>
  );
}

/**
 * « Activité »: what the unit did over a period, by type of mission, and who
 * did it. Every figure opens the list of what it counts.
 */
export function Activity({ data, query }: { data: ActivityFigures; query: ActivityQuery }) {
  if (data.since === null) {
    return (
      <EmptyState
        icon={<CalendarHeart />}
        title="Aucune mission pour l'instant."
        description="Les chiffres arrivent avec la première."
        action={
          <Button asChild>
            <Link href="/benevoles/missions/nouvelle">Ajouter une mission</Link>
          </Button>
        }
      />
    );
  }
  const start = data.months[0]?.month;
  const startsBefore = start !== undefined && new Date(`${start}-01T00:00:00.000Z`) < data.since;
  const typeParam = MISSION_TYPE_FILTERS.find((f) => f.type === query.type)?.param;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <PeriodFilter
          period={query.periode}
          href={(periode) => activityHref({ ...query, periode })}
        />
        <nav aria-label="Type de mission" className="flex flex-wrap gap-2">
          {MISSION_TYPE_FILTERS.map(({ type, label }) => (
            <Link
              key={label}
              href={activityHref({ ...query, type })}
              scroll={false}
              aria-current={type === query.type ? "true" : undefined}
              className={filterClasses(type === query.type)}
            >
              <SteadyLabel>{label}</SteadyLabel>
            </Link>
          ))}
        </nav>
        <p className="text-small text-muted">
          Missions notées dans Binivole depuis le {formatDate(data.since)}.
          {startsBefore && " Avant cette date, seules celles ajoutées après coup comptent."}
        </p>
        {data.toConfirm > 0 && (
          <Link
            href={`/benevoles/missions${typeParam ? `?type=${typeParam}` : ""}`}
            className="inline-flex min-h-11 items-center self-start rounded-inner text-small font-medium underline underline-offset-4 focus-ring"
          >
            {data.toConfirm} mission{s(data.toConfirm)} à confirmer ne{" "}
            {data.toConfirm >= 2 ? "comptent" : "compte"} pas encore.
          </Link>
        )}
      </div>
      <h2 className="sr-only">En bref</h2>
      <Cards data={data} query={query} />
      {data.selected.missions === 0 ? (
        <>
          <p className="text-body">
            {query.type
              ? "Aucune mission de ce type sur cette période."
              : "Aucune mission sur cette période."}
          </p>
          <OtherFigures data={data} query={query} />
        </>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="flex min-w-0 flex-col gap-5">
            <Months data={data} query={query} />
            <Spread data={data} query={query} />
            <OtherFigures data={data} query={query} />
          </div>
          <Ranking people={data.people} query={query} />
        </div>
      )}
    </div>
  );
}
