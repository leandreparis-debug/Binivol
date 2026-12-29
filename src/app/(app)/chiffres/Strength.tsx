import Link from "next/link";
import {
  ArrowRight,
  Ban,
  ChevronRight,
  GraduationCap,
  Heart,
  Pause,
  Presentation,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { BarChart } from "@/components/ui/BarChart";
import { Card, CardTitle } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { FlowChart } from "@/components/ui/FlowChart";
import { MonthChart } from "@/components/ui/MonthChart";
import { ScrollRegion } from "@/components/ui/ScrollRegion";
import { StatCard, type StatCardIconTone } from "@/components/ui/StatCard";
import { cn } from "@/lib/cn";
import { CANDIDACY_STAGE_LABELS } from "@/lib/labels";
import { ARRIVAL_PERIOD_LABELS } from "@/server/dashboard/aggregates";
import type {
  DlusDashboard,
  Figure,
  IndicatorFigure,
  LabelledFigure,
  STATUS_CARDS,
} from "@/server/services/dlusDashboard";
import { PeriodFilter } from "./PeriodFilter";
import { PhoneFold } from "./PhoneFold";
import { strengthHref } from "./query";

const PEOPLE: [string, string] = ["personne", "personnes"];
/** In French, the plural starts at 2. */
const count = (n: number, [one, many]: [string, string]) => `${String(n)} ${n >= 2 ? many : one}`;
const signed = (n: number) => (n > 0 ? `+${String(n)}` : n < 0 ? `−${String(-n)}` : "0");

interface Mark {
  Icon: LucideIcon;
  tone: StatCardIconTone;
}
/** The indicators can be changed in the settings: an unknown one gets the last mark. */
const INDICATOR_MARKS: Partial<Record<string, Mark>> = {
  SECOURISTES: { Icon: Heart, tone: "salmon" },
  BENURS: { Icon: Users, tone: "green" },
  STAGIAIRES_FORMATION: { Icon: UserPlus, tone: "lilac" },
  STAGIAIRES_SECOURS: { Icon: UserPlus, tone: "lilac" },
  FORMATEURS_PSC: { Icon: Presentation, tone: "sky" },
};
const OTHER_MARK: Mark = { Icon: GraduationCap, tone: "yellow" };

const STATUS_MARKS: Record<(typeof STATUS_CARDS)[number], Mark & { label: string }> = {
  ACTIVE: { label: "Bénévoles actifs", Icon: Users, tone: "green" },
  PAUSED: { label: "En pause", Icon: Pause, tone: "yellow" },
  SUSPENDED: { label: "Suspendus", Icon: Ban, tone: "salmon" },
};

const linkClasses =
  "inline-flex min-h-11 min-w-11 items-center rounded-inner text-ink underline underline-offset-4 focus-ring";
/** Two rows shared by the line: the cards keep one height, with or without a link below. */
const cardItem = "row-span-2 mb-3 grid grid-rows-subgrid";
const cardLink = "block hover-lift rounded-card focus-ring";

/** By the variation and under the trend: both compare with a past that is not fully known. */
function PastNote() {
  return (
    <p className="text-small text-muted">
      Estimation : les personnes en pause, suspendues ou inactives aujourd&apos;hui ne sont pas
      comptées dans le passé.
    </p>
  );
}

function IndicatorCard({
  figure: { key, label, value, href, past, expiring, detail },
  highlight,
  alertDays,
}: {
  figure: IndicatorFigure;
  highlight: boolean;
  alertDays: number;
}) {
  const { Icon, tone } = INDICATOR_MARKS[key] ?? OTHER_MARK;
  return (
    <li className={cardItem}>
      <Link href={href} className={cardLink} data-testid={`indicator-${key}`}>
        <StatCard
          className="h-full"
          variant={highlight ? "highlight" : "default"}
          label={label}
          value={value}
          icon={<Icon />}
          iconTone={tone}
          {...(past &&
            (past.variation === 0
              ? { footer: "Stable depuis un an" }
              : {
                  delta: signed(past.variation),
                  deltaTone: past.variation > 0 ? ("up" as const) : ("down" as const),
                  footer: "depuis un an",
                }))}
          extra={detail && `${detail.label} : ${String(detail.count)}`}
        />
      </Link>
      {expiring !== null && expiring.value > 0 && (
        <Link
          href={expiring.href}
          className={cn(linkClasses, "justify-self-start px-1 text-small")}
        >
          {expiring.value} {expiring.value >= 2 ? "expirent" : "expire"} sous {alertDays} jours
          <span className="sr-only">, {label}</span>
        </Link>
      )}
    </li>
  );
}

function Cards({ data }: { data: DlusDashboard }) {
  return (
    <div className="flex flex-col">
      <ul className="grid grid-cols-2 gap-x-3 md:grid-cols-3 xl:grid-cols-5">
        {data.indicators.map((figure, i) => (
          <IndicatorCard
            key={figure.key}
            figure={figure}
            highlight={i === 0}
            alertDays={data.alertDays}
          />
        ))}
        {data.statuses.map(({ status, value, href }) => {
          const { label, Icon, tone } = STATUS_MARKS[status as keyof typeof STATUS_MARKS];
          return (
            <li key={status} className={cardItem}>
              <Link href={href} className={cardLink}>
                <StatCard
                  className="h-full"
                  label={label}
                  value={value}
                  icon={<Icon />}
                  iconTone={tone}
                />
              </Link>
            </li>
          );
        })}
      </ul>
      {data.indicators.some((i) => i.past) && <PastNote />}
    </div>
  );
}

function Trend({ data }: { data: DlusDashboard }) {
  const { evolution, flows, indicators, withoutEntryDate } = data;
  const yearAgo = indicators.find((i) => i.key === evolution.key)?.past;
  return (
    <section aria-labelledby="strength-trend" className="min-w-0">
      <Card className="flex flex-col gap-4">
        <CardTitle id="strength-trend">Évolution sur 12 mois</CardTitle>
        <nav aria-label="Évolution de" className="flex flex-wrap gap-2">
          {evolution.choices.map(({ key, label }) => (
            <Link
              key={key}
              href={strengthHref(flows.period, key)}
              scroll={false}
              aria-current={key === evolution.key ? "true" : undefined}
              className={filterClasses(key === evolution.key)}
            >
              <SteadyLabel>{label}</SteadyLabel>
            </Link>
          ))}
        </nav>
        <MonthChart
          snapshot
          title={`${evolution.label} à la fin de chaque mois`}
          unit={PEOPLE}
          series={[evolution.label]}
          months={evolution.months.map(({ label, current, value, href }) => ({
            label,
            current,
            values: [value],
            href,
          }))}
        />
        <div className="flex flex-col">
          {yearAgo && (
            <Link href={yearAgo.href} className={cn(linkClasses, "self-start text-small")}>
              {count(yearAgo.value, PEOPLE)} il y a un an
            </Link>
          )}
          <PastNote />
          {withoutEntryDate.value > 0 && (
            <Link href={withoutEntryDate.href} className={cn(linkClasses, "self-start text-small")}>
              {count(withoutEntryDate.value, PEOPLE)} sans date d&apos;entrée ne{" "}
              {withoutEntryDate.value >= 2 ? "comptent" : "compte"} pas dans le passé.
            </Link>
          )}
        </div>
      </Card>
    </section>
  );
}

/** A figure on its line, with the list it opens. Without a value there is no list to open. */
function FigureRow({ label, value, href }: { label: string; value: string | null; href: string }) {
  const row = "flex min-h-11 items-center justify-between gap-4 text-body";
  return (
    <li>
      {value === null ? (
        <span className={row}>
          <span>{label}</span> <span className="pr-7 text-muted">n. c.</span>
        </span>
      ) : (
        <Link href={href} className={cn(row, "rounded-inner focus-ring hover:underline")}>
          <span>{label}</span>{" "}
          <span className="inline-flex items-center gap-3 font-semibold tabular-nums">
            {value} <ChevronRight aria-hidden="true" className="size-4" />
          </span>
        </Link>
      )}
    </li>
  );
}

const rowsClasses = "flex flex-col divide-y divide-line";

/** Bars that open their people. */
function People({ title, figures }: { title: string; figures: LabelledFigure[] }) {
  return (
    <BarChart
      title={title}
      primaryLabel="personnes"
      unit={PEOPLE}
      data={figures.map(({ label, value, href }) => ({ label, primary: value, href }))}
    />
  );
}

function Flows({ data }: { data: DlusDashboard }) {
  const { evolution, flows } = data;
  const [first] = evolution.choices;
  return (
    <section aria-labelledby="strength-flows" className="min-w-0">
      <Card className="flex flex-col gap-4">
        <CardTitle id="strength-flows">Arrivées et départs</CardTitle>
        <PeriodFilter
          period={flows.period}
          href={(p) => strengthHref(p, evolution.key === first?.key ? null : evolution.key)}
        />
        <FlowChart
          title="Par mois"
          data={flows.months.map((m) => ({
            label: m.label,
            current: m.current,
            arrivals: m.arrivals.value,
            departures: m.departures.value,
            arrivalsHref: m.arrivals.href,
            departuresHref: m.departures.href,
          }))}
        />
        <ul className={rowsClasses}>
          <FigureRow
            label="Arrivées"
            value={String(flows.arrivals.value)}
            href={flows.arrivals.href}
          />
          <FigureRow
            label="Départs"
            value={String(flows.departures.value)}
            href={flows.departures.href}
          />
          <li className="flex min-h-11 items-center justify-between gap-4 text-body">
            <span>Solde</span>{" "}
            <span className="pr-7 font-semibold tabular-nums">{signed(flows.balance)}</span>
          </li>
        </ul>
        {flows.arrivals.value > 0 && (
          <People title="Arrivées par activité" figures={flows.byActivity} />
        )}
        {flows.departures.value > 0 && <People title="Motifs de départ" figures={flows.reasons} />}
      </Card>
    </section>
  );
}

function Integration({ data }: { data: DlusDashboard }) {
  const { medianDays, successRate, done, closed, funnel, overdue, toCountersign } =
    data.integration;
  return (
    <PhoneFold id="strength-integration" title="Intégration">
      <div>
        <h3 className="text-body font-semibold">
          {`Candidatures terminées, ${ARRIVAL_PERIOD_LABELS[data.flows.period].toLowerCase()}`}
        </h3>
        <ul className={rowsClasses}>
          <FigureRow
            label="Durée médiane"
            value={medianDays === null ? null : count(medianDays, ["jour", "jours"])}
            href={done.href}
          />
          <FigureRow
            label="Candidatures abouties"
            value={successRate === null ? null : `${String(successRate)}\u00a0%`}
            href={closed.href}
          />
        </ul>
      </div>
      <BarChart
        title="Candidats en cours, par étape"
        primaryLabel="personnes"
        unit={PEOPLE}
        data={funnel.map(({ stage, value, averageDays, href }) => ({
          label: CANDIDACY_STAGE_LABELS[stage],
          primary: value,
          href,
          ...(averageDays !== null && {
            note: `${count(averageDays, ["jour", "jours"])} en moyenne`,
          }),
        }))}
      />
      <ul className={rowsClasses}>
        <FigureRow label="Relances en retard" value={String(overdue.value)} href={overdue.href} />
        <FigureRow
          label="Dossiers à contresigner"
          value={String(toCountersign.value)}
          href={toCountersign.href}
        />
      </ul>
    </PhoneFold>
  );
}

function Retention({ data }: { data: DlusDashboard }) {
  const { cohorts, total } = data.retention;
  const cell = "py-0.5 text-right tabular-nums";
  const link = ({ value, href }: Figure, [one, many]: [string, string], when: string) => (
    <Link href={href} className={cn(linkClasses, "justify-end font-semibold")}>
      {value}{" "}
      <span className="sr-only">
        {value >= 2 ? many : one}, {when}
      </span>
    </Link>
  );
  const rows = [
    ...cohorts.map((c) => ({ ...c, when: c.label })),
    { key: "total", label: "En tout", when: "en tout", ...total },
  ];
  return (
    <PhoneFold id="strength-retention" title="Fidélisation">
      {total.entered.value === 0 ? (
        <p className="text-body">Pas assez de recul.</p>
      ) : (
        <>
          <p className="text-body">
            {total.rate}&nbsp;% des personnes arrivées sont restées au moins un an.
          </p>
          <ScrollRegion label="Restés un an, par trimestre d'arrivée">
            <table className="w-full text-small">
              <caption className="sr-only">Restés un an, par trimestre d&apos;arrivée</caption>
              <thead>
                <tr>
                  <th scope="col" className="py-2 text-left font-medium">
                    Trimestre
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Arrivés
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Restés
                  </th>
                  <th scope="col" className="py-2 text-right font-medium sm:w-1/2">
                    Part
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ key, label, when, entered, retained, rate }) => (
                  <tr
                    key={key}
                    className="border-t border-line last:border-ink last:*:font-semibold"
                  >
                    <th scope="row" className="py-0.5 text-left font-normal">
                      {label}
                    </th>
                    <td className={cell}>{link(entered, ["arrivé", "arrivés"], when)}</td>
                    <td className={cell}>{link(retained, ["resté", "restés"], when)}</td>
                    <td className={cell}>
                      <span className="flex items-center justify-end gap-3">
                        {rate !== null && (
                          <span
                            aria-hidden="true"
                            className="ml-6 hidden h-4 flex-1 overflow-hidden rounded-bar bg-veil sm:block"
                          >
                            <span
                              className="block h-full origin-left animate-grow-x rounded-bar bg-ink"
                              style={{ width: `${String(rate)}%` }}
                            />
                          </span>
                        )}
                        <span className="min-w-12">
                          {rate === null ? "n. c." : `${String(rate)}\u00a0%`}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </>
      )}
    </PhoneFold>
  );
}

/**
 * « Effectifs »: the strength of the unit, for every account. Every figure
 * opens the list of the people it counts. Computer: two columns; phone: one,
 * the blocks after « Arrivées et départs » folded.
 */
export function Strength({ data }: { data: DlusDashboard }) {
  const column = "flex min-w-0 flex-col gap-5";
  return (
    <div className="flex flex-col gap-5" data-testid="dlus-dashboard">
      <h2 className="sr-only">En bref</h2>
      <Cards data={data} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className={column}>
          <Trend data={data} />
          <Flows data={data} />
        </div>
        <div className={column}>
          <Integration data={data} />
          <Retention data={data} />
          <PhoneFold id="strength-seniority" title="Ancienneté">
            <People title="Bénévoles actifs, par années de présence" figures={data.seniority} />
          </PhoneFold>
          <PhoneFold id="strength-appointments" title="Nominations">
            {data.appointments.length === 0 ? (
              <p className="text-body">Aucune nomination.</p>
            ) : (
              <People title="Nominations en cours, par fonction" figures={data.appointments} />
            )}
          </PhoneFold>
        </div>
      </div>
      <Link
        href="/formations?inscriptions=recentes"
        className={cn(linkClasses, "gap-2 self-start text-body font-medium")}
      >
        Voir les dernières inscriptions en formation
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </div>
  );
}
