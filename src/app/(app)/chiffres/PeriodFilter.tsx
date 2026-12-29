import Link from "next/link";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import {
  ARRIVAL_PERIOD_LABELS,
  ARRIVAL_PERIODS,
  type ArrivalPeriod,
} from "@/server/dashboard/aggregates";

/**
 * The period of the figures, the same words on both tabs of Chiffres. `href`
 * gives the address for a period, with the other choices of the page kept.
 */
export function PeriodFilter({
  period,
  href,
  label = "Période",
}: {
  period: ArrivalPeriod;
  href: (period: ArrivalPeriod) => string;
  label?: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {ARRIVAL_PERIODS.map((p) => (
        <Link
          key={p}
          href={href(p)}
          scroll={false}
          aria-current={p === period ? "true" : undefined}
          className={filterClasses(p === period)}
        >
          <SteadyLabel>{ARRIVAL_PERIOD_LABELS[p]}</SteadyLabel>
        </Link>
      ))}
    </nav>
  );
}
