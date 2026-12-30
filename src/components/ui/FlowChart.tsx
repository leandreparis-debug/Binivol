import Link from "next/link";
import { cn } from "@/lib/cn";

export interface FlowDatum {
  label: string;
  arrivals: number;
  departures: number;
  /** The current month: its arrivals bar is green, outlined in ink. */
  current?: boolean;
  /** The lists behind the two figures, opened from the table. */
  arrivalsHref?: string;
  departuresHref?: string;
}

/** Picks a round upper bound for the axis (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10ⁿ). */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => normalized <= s) ?? 10;
  return step * magnitude;
}

/** A value of the table; with its list, a link that says the whole figure. */
function Cell({ value, name, href }: { value: number; name: string; href?: string }) {
  return (
    <td className="py-1 text-right tabular-nums">
      {href ? (
        <Link
          href={href}
          className="inline-flex min-h-11 min-w-11 items-center justify-end rounded-inner font-semibold underline underline-offset-4 focus-ring"
        >
          {value} <span className="sr-only">{name}</span>
        </Link>
      ) : (
        value
      )}
    </td>
  );
}

export interface FlowChartProps extends Omit<React.HTMLAttributes<HTMLElement>, "children"> {
  title: string;
  data: FlowDatum[];
  /** Heading level of the title. Default 3. */
  level?: 3 | 4;
  /** Height of the plot area in pixels. Default 150. */
  height?: number;
}

/**
 * Arrivals and departures per month, side by side, drawn by hand (no chart
 * library): arrivals in ink (the current month green, outlined), departures hatched
 * ink (pattern reserved to data), never told by colour alone — the legend
 * names both, a sentence sums them up for screen readers and the figures,
 * with the balance, sit in a table that unfolds.
 */
export function FlowChart({
  title,
  data,
  level = 3,
  height = 150,
  className,
  ...rest
}: FlowChartProps) {
  const max = niceMax(Math.max(1, ...data.flatMap((d) => [d.arrivals, d.departures])));
  const Heading = level === 3 ? "h3" : "h4";
  const totalIn = data.reduce((s, d) => s + d.arrivals, 0);
  const totalOut = data.reduce((s, d) => s + d.departures, 0);
  const summary = `${String(totalIn)} arrivée${totalIn > 1 ? "s" : ""} et ${String(totalOut)} départ${totalOut > 1 ? "s" : ""} sur la période, solde ${totalIn - totalOut >= 0 ? "+" : ""}${String(totalIn - totalOut)}. ${data
    .map((d) => `${d.label} : ${String(d.arrivals)} / ${String(d.departures)}`)
    .join(" ; ")}.`;
  return (
    <figure className={cn("flex flex-col gap-3", className)} {...rest}>
      <figcaption className="flex flex-col gap-1">
        <Heading className="text-body font-semibold text-ink">{title}</Heading>
        <span className="sr-only">{summary}</span>
      </figcaption>
      <div
        aria-hidden="true"
        className="grid items-end gap-1 sm:gap-2"
        style={{ gridTemplateColumns: `repeat(${String(data.length)}, minmax(0, 1fr))`, height }}
      >
        {data.map((d) => (
          <div key={d.label} className="flex h-full items-end justify-center gap-0.5">
            {[
              { value: d.arrivals, paint: d.current ? "border border-ink bg-action" : "bg-ink" },
              { value: d.departures, paint: "bg-hatch-ink" },
            ].map(({ value, paint }, i) => (
              // The place stays without its bar: a border alone would show at 0.
              <span key={i} data-slot className="flex h-full w-1/2 max-w-4 items-end">
                {value > 0 && (
                  <span
                    data-bar
                    className={cn("w-full origin-bottom animate-grow rounded-t-bar", paint)}
                    style={{ height: `${String((value / max) * 100)}%` }}
                  />
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="grid gap-1 text-[11px] text-muted sm:gap-2"
        style={{ gridTemplateColumns: `repeat(${String(data.length)}, minmax(0, 1fr))` }}
      >
        {data.map((d) => (
          <span key={d.label} className="text-center">
            {/* A phone has no room for « sept. » under twelve bars. */}
            <span className="sm:hidden">{d.label.charAt(0).toUpperCase()}</span>
            <span className="max-sm:hidden">{d.label.split(" ")[0]}</span>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-small text-muted" aria-hidden="true">
        <span className="inline-flex items-center gap-2">
          <span className="size-3 rounded-bar bg-ink" />
          Arrivées
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="size-3 rounded-[4px] border border-ink bg-action" />
          Mois en cours
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="size-3 rounded-bar bg-hatch-ink" />
          Départs
        </span>
      </div>
      <details className="text-small">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-ink-2 focus-ring">
          Voir les données
        </summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="py-1 font-medium">
                Mois
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Arrivées
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Départs
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Solde
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.label} className="border-t border-line">
                <th scope="row" className="py-1 font-normal text-ink">
                  {d.label}
                </th>
                <Cell
                  value={d.arrivals}
                  name={`arrivée${d.arrivals >= 2 ? "s" : ""}, ${d.label}`}
                  href={d.arrivalsHref}
                />
                <Cell
                  value={d.departures}
                  name={`départ${d.departures >= 2 ? "s" : ""}, ${d.label}`}
                  href={d.departuresHref}
                />
                <td className="py-1 text-right tabular-nums">
                  {d.arrivals - d.departures > 0 ? "+" : ""}
                  {d.arrivals - d.departures}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
