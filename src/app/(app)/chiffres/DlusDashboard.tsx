import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BarChart } from "@/components/ui/BarChart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { FlowChart } from "@/components/ui/FlowChart";
import { StatCard } from "@/components/ui/StatCard";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDate } from "@/lib/dates";
import { CANDIDACY_STAGE_LABELS } from "@/lib/labels";
import {
  ARRIVAL_PERIOD_LABELS,
  ARRIVAL_PERIODS,
  type ArrivalPeriod,
} from "@/server/dashboard/aggregates";
import type {
  DlusDashboard as Dashboard,
  EnrolmentStatus,
  RecentEnrolment,
} from "@/server/services/dlusDashboard";

const ENROLMENT_KEY: Record<EnrolmentStatus, "enrol-registered" | "enrol-confirmed"> = {
  REGISTERED: "enrol-registered",
  CONFIRMED: "enrol-confirmed",
};

function signed(n: number): string {
  return n > 0 ? `+${String(n)}` : n < 0 ? `−${String(-n)}` : "0";
}

/**
 * The DLUS overview (/chiffres, step 16): operational strength (one
 * highlighted figure: « Secouristes »), the latest enrolments, the arrivals.
 * Every figure opens the directory filtered on the people it counts.
 * Computer: figures on top, Arrivées 2/3 and Inscriptions 1/3; tablet: two
 * columns; phone: one column, figures in a 2-column grid.
 */
export function DlusDashboard({
  data,
  enrolments,
}: {
  data: Dashboard;
  enrolments: RecentEnrolment[];
}) {
  const { alertDays, indicators, flows, integration, retention } = data;
  return (
    <div className="flex flex-col gap-8" data-testid="dlus-dashboard">
      <section aria-labelledby="dlus-effectifs" className="flex flex-col gap-4">
        <h2 id="dlus-effectifs" className="text-section text-ink">
          Effectifs opérationnels
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 xl:grid-cols-4">
          {indicators.map((ind, i) => (
            <li key={ind.key}>
              <Link
                href={ind.href}
                className="block h-full hover-lift rounded-card focus-ring"
                data-testid={`indicator-${ind.key}`}
              >
                <StatCard
                  className="h-full"
                  variant={i === 0 ? "highlight" : "default"}
                  label={ind.label}
                  value={String(ind.value)}
                  arrow
                  {...(ind.past && {
                    delta: signed(ind.past.variation),
                    deltaTone:
                      ind.past.variation > 0 ? "up" : ind.past.variation < 0 ? "down" : "neutral",
                  })}
                  footer={
                    [
                      ind.past && `depuis le ${ind.past.since}`,
                      ind.detail && `${ind.detail.label} : ${String(ind.detail.count)}`,
                    ]
                      .filter(Boolean)
                      .join(", ") || undefined
                  }
                  extra={
                    ind.expiring?.value ? (
                      <StatusDot
                        status="soon"
                        label={`${String(ind.expiring.value)} expire${ind.expiring.value > 1 ? "nt" : ""} sous ${String(alertDays)} jours`}
                      />
                    ) : undefined
                  }
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        <section aria-labelledby="dlus-arrivees" className="md:col-span-2 lg:col-span-2">
          <Card className="flex flex-col gap-6">
            <CardHeader className="mb-0">
              <CardTitle as="h2" id="dlus-arrivees">
                Arrivées
              </CardTitle>
              <nav aria-label="Période des arrivées" className="flex flex-wrap gap-1">
                {ARRIVAL_PERIODS.map((p: ArrivalPeriod) => (
                  <Link
                    key={p}
                    href={`/chiffres?periode=${p}`}
                    scroll={false}
                    aria-current={flows.period === p ? "true" : undefined}
                    className={filterClasses(flows.period === p)}
                  >
                    <SteadyLabel>{ARRIVAL_PERIOD_LABELS[p]}</SteadyLabel>
                  </Link>
                ))}
              </nav>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  ["Arrivées", String(flows.arrivals.value)],
                  ["Départs", String(flows.departures.value)],
                  [
                    "Délai médian candidature → bénévole",
                    integration.medianDays === null
                      ? "n. c."
                      : `${String(integration.medianDays)} j`,
                  ],
                  [
                    "Taux de transformation",
                    integration.successRate === null
                      ? "n. c."
                      : `${String(integration.successRate)} %`,
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col gap-1 rounded-inner bg-veil/60 p-3">
                    <dt className="text-small text-ink-2">{label}</dt>
                    <dd className="font-display text-section text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
              <FlowChart
                title={`Arrivées et départs par mois (${ARRIVAL_PERIOD_LABELS[flows.period].toLowerCase()})`}
                data={flows.months.map((m) => ({
                  label: m.label,
                  current: m.current,
                  arrivals: m.arrivals.value,
                  departures: m.departures.value,
                }))}
              />
              <section aria-labelledby="dlus-entonnoir" className="flex flex-col gap-2">
                <h3 id="dlus-entonnoir" className="text-body font-semibold text-ink">
                  Candidatures en cours, par étape
                </h3>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {integration.funnel.map((s) => (
                    <li key={s.stage}>
                      <Link
                        href={s.href}
                        className="flex min-h-11 flex-col rounded-inner border border-line px-3 py-2 focus-ring hover:bg-veil"
                      >
                        <span className="text-small text-ink-2">
                          {CANDIDACY_STAGE_LABELS[s.stage]}
                        </span>
                        <span className="font-display text-section text-ink">{s.value}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
              <BarChart
                title="Arrivées par activité"
                primaryLabel="arrivées"
                data={flows.byActivity.map((a) => ({
                  label: a.label,
                  primary: a.value,
                }))}
              />
              <BarChart
                title="Fidélisation : encore présents 12 mois après l'entrée"
                primaryLabel="restés"
                secondaryLabel="partis"
                data={retention.cohorts.map((c) => ({
                  label: c.label,
                  primary: c.retained.value,
                  secondary: c.entered.value - c.retained.value,
                  note: c.rate === null ? "n. c." : `${String(c.rate)} %`,
                }))}
              />
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="dlus-inscriptions" className="md:col-span-2 lg:col-span-1">
          <Card className="flex h-full flex-col">
            <CardHeader>
              <CardTitle as="h2" id="dlus-inscriptions">
                Dernières inscriptions en formation
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {enrolments.length === 0 ? (
                <p className="text-body text-muted">Aucune inscription.</p>
              ) : (
                <ul className="flex flex-col gap-2" data-testid="dlus-enrolments">
                  {enrolments.map((e) => (
                    <li
                      key={e.id}
                      className="flex flex-col gap-1 rounded-inner bg-veil/60 px-4 py-3"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        {e.person.ref ? (
                          <Link
                            href={`/benevoles/${e.person.ref}`}
                            className="inline-flex min-h-11 items-center text-body font-semibold text-ink underline-offset-4 focus-ring hover:underline"
                          >
                            {e.person.name}
                          </Link>
                        ) : (
                          <span className="text-body font-semibold text-ink">{e.person.name}</span>
                        )}
                        <StatusDot status={ENROLMENT_KEY[e.status]} />
                      </span>
                      <span className="text-small text-ink-2">{e.training}</span>
                      <span className="text-small text-muted">
                        Inscrit le <span className="font-mono">{formatDate(e.at)}</span>
                        {e.sessionDate && (
                          <>
                            {", pour le "}
                            <span className="font-mono">{formatDate(e.sessionDate)}</span>
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href="/formations?inscriptions=recentes"
                className="inline-flex min-h-11 items-center gap-2 self-start text-small font-medium text-ink underline-offset-4 focus-ring hover:underline"
              >
                Tout voir <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  );
}
