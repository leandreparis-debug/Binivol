import Link from "next/link";
import { cn } from "@/lib/cn";
import { ScrollRegion } from "./ScrollRegion";

/** Told apart without any colour: each one is ink, or has ink stripes or an ink outline. */
export type MonthPattern = "solid" | "green" | "hatched" | "dotted";

export interface MonthDatum {
  /** « nov. 2026 ». */
  label: string;
  /** The current month: its label is in bold, « en cours » in the table. */
  current?: boolean;
  /** One value per series, in the same order. */
  values: number[];
  /** The list behind the total of the month. */
  href?: string;
}

export interface MonthChartProps extends Omit<React.HTMLAttributes<HTMLElement>, "children"> {
  title: string;
  months: MonthDatum[];
  /** One to four names, bottom to top. */
  series: string[];
  /** One pattern per series, so that a series shown alone keeps its own. Default: by position. */
  patterns?: readonly MonthPattern[];
  /** What is counted: singular, plural. */
  unit: [string, string];
  /**
   * The values are a state (people present), not a flow: months are never added
   * up, and the last one is today.
   */
  snapshot?: boolean;
  /** Heading level of the title. Default 3. */
  level?: 3 | 4;
  /** Height of the plot area in pixels. Default 170. */
  height?: number;
}

const PATTERN_CLASSES: Record<MonthPattern, string> = {
  solid: "bg-ink",
  green: "border border-ink bg-action",
  hatched: "bg-hatch-ink",
  dotted:
    "border border-ink bg-surface bg-[radial-gradient(var(--ink)_1px,transparent_1.4px)] bg-size-[5px_5px]",
};
const BY_POSITION: readonly MonthPattern[] = ["solid", "green", "hatched", "dotted"];

const sum = (values: readonly number[]) => values.reduce((s, v) => s + v, 0);
const format = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
/** Above a bar there is no room for « 124,5 »: the table has the exact value. */
const formatShort = (n: number) => format(n >= 10 ? Math.round(n) : n);
/** « 1,2 k », « 12 k »: twelve totals from 1 000 up do not fit side by side on a phone. */
const formatThousands = (n: number) => `${formatShort(Math.round(n) / 1000)}\u00a0k`;

const SEGMENT_MIN = 4;
const SEGMENT_GAP = 2;
/** Room for the smallest segments and their gaps: a low bar never runs into its total. */
const barMinHeight = (values: readonly number[]) => {
  const segments = values.filter((v) => v > 0).length;
  return segments === 0 ? 0 : segments * SEGMENT_MIN + (segments - 1) * SEGMENT_GAP;
};

/**
 * Stacked bars, one column per month, drawn by hand (no chart library). The
 * bars are hidden from screen readers and are never the only way: a sentence
 * sums them up, and a table that unfolds holds every value, its totals linking
 * to the lists when `href` is given.
 */
export function MonthChart({
  title,
  months,
  series,
  patterns = BY_POSITION,
  unit,
  snapshot = false,
  level = 3,
  height = 170,
  className,
  ...rest
}: MonthChartProps) {
  const Heading = level === 3 ? "h3" : "h4";
  const heading = <Heading className="text-body font-semibold text-ink">{title}</Heading>;
  const rows = months.map((m) => ({ ...m, total: sum(m.values) }));
  const max = Math.max(0, ...rows.map((m) => m.total));
  if (max === 0) {
    return (
      <figure className={cn("flex flex-col gap-3", className)} {...rest}>
        <figcaption>{heading}</figcaption>
        <p className="text-body text-muted">Rien à montrer sur cette période.</p>
      </figure>
    );
  }

  const classesOf = (i: number) => {
    const pattern = patterns[i];
    return pattern && PATTERN_CLASSES[pattern];
  };
  const several = series.length > 1;
  const total = sum(rows.map((m) => m.total));
  // In French, the plural starts at 2.
  const count = (n: number) => `${format(n)} ${n >= 2 ? unit[1] : unit[0]}`;
  const highest = rows.find((m) => m.total === max);
  const current = rows.find((m) => m.current);
  const [start, end] = [rows[0], rows.at(-1)];
  const summary = [
    !snapshot
      ? `${count(total)} sur la période.`
      : start &&
        end &&
        `De ${count(start.total)} (${start.label}) à ${count(end.total)} (${end.label}).`,
    highest && `Mois le plus haut : ${highest.label}, ${count(highest.total)}.`,
    !snapshot && current && `Mois en cours : ${current.label}, ${count(current.total)}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const columns = { gridTemplateColumns: `repeat(${String(rows.length)}, minmax(0, 1fr))` };
  const cell = "py-1 pl-3 text-right tabular-nums";

  return (
    <figure className={cn("flex flex-col gap-3", className)} {...rest}>
      <figcaption className="flex flex-col gap-1">
        {heading}
        <span className="sr-only">{summary}</span>
      </figcaption>
      <div aria-hidden="true" className="flex flex-col gap-1">
        <div className="grid gap-1 sm:gap-2" style={{ ...columns, height }}>
          {rows.map((m) => (
            // The padding keeps room for the total above the highest bar.
            <div key={m.label} data-month className="flex h-full items-end justify-center pt-5">
              <div
                className="relative w-full max-w-6"
                style={{
                  height: `${String((m.total / max) * 100)}%`,
                  minHeight: barMinHeight(m.values),
                }}
              >
                <span className="absolute bottom-full left-1/2 -translate-x-1/2 text-[11px] leading-4 font-semibold whitespace-nowrap text-ink tabular-nums">
                  {Math.round(m.total) >= 1000 ? (
                    <>
                      <span className="sm:hidden">{formatThousands(m.total)}</span>
                      <span className="max-sm:hidden">{formatShort(m.total)}</span>
                    </>
                  ) : (
                    formatShort(m.total)
                  )}
                </span>
                <div
                  className="absolute inset-0 flex origin-bottom animate-grow flex-col-reverse"
                  style={{ gap: SEGMENT_GAP }}
                >
                  {m.values.map((value, i) =>
                    value > 0 ? (
                      <span
                        key={series[i]}
                        data-pattern={patterns[i]}
                        className={cn("basis-0 last:rounded-t-bar", classesOf(i))}
                        // Shares of 100: a sum of flex-grow below 1 would leave the bar unfilled.
                        style={{ flexGrow: (value / m.total) * 100, minHeight: SEGMENT_MIN }}
                      />
                    ) : null,
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-1 text-[11px] text-muted sm:gap-2" style={columns}>
          {rows.map((m) => (
            <span key={m.label} className={cn("text-center", m.current && "font-bold")}>
              {/* A phone has no room for « sept. » under twelve bars. */}
              <span className="sm:hidden">{m.label.charAt(0).toUpperCase()}</span>
              <span className="max-sm:hidden">{m.label.split(" ")[0]}</span>
            </span>
          ))}
        </div>
      </div>
      {several && (
        <div
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted"
        >
          {series.map((name, i) => (
            <span key={name} data-legend className="inline-flex items-center gap-2">
              <span
                data-pattern={patterns[i]}
                className={cn("size-3.5 rounded-[4px]", classesOf(i))}
              />
              {name}
            </span>
          ))}
        </div>
      )}
      <details className="text-small">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-ink-2 focus-ring">
          Voir les données
        </summary>
        <ScrollRegion label={title} className="mt-2">
          <table className="w-full text-left">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="text-muted">
                <th scope="col" className="py-1 font-medium">
                  Mois
                </th>
                {(several ? ["Total", ...series] : series).map((name) => (
                  <th key={name} scope="col" className="py-1 pl-3 text-right font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.label} className="border-t border-line">
                  <th scope="row" className="py-1 font-normal text-ink">
                    {m.label}
                    {m.current && (snapshot ? " (aujourd'hui)" : " (en cours)")}
                  </th>
                  {/* First, so that a phone shows the links without scrolling. */}
                  <td className={cell}>
                    {m.href ? (
                      <Link
                        href={m.href}
                        className="inline-flex min-h-11 min-w-11 items-center justify-end rounded-inner font-semibold underline underline-offset-4 focus-ring"
                      >
                        {format(m.total)}{" "}
                        <span className="sr-only">
                          {m.total >= 2 ? unit[1] : unit[0]}, {m.label}
                        </span>
                      </Link>
                    ) : (
                      format(m.total)
                    )}
                  </td>
                  {several &&
                    series.map((name, i) => (
                      <td key={name} className={cell}>
                        {format(m.values[i] ?? 0)}
                      </td>
                    ))}
                </tr>
              ))}
            </tbody>
            {!snapshot && (
              <tfoot>
                <tr className="border-t border-ink font-semibold">
                  <th scope="row" className="py-1">
                    Période
                  </th>
                  <td className={cell}>{format(total)}</td>
                  {several &&
                    series.map((name, i) => (
                      <td key={name} className={cell}>
                        {format(sum(rows.map((m) => m.values[i] ?? 0)))}
                      </td>
                    ))}
                </tr>
              </tfoot>
            )}
          </table>
        </ScrollRegion>
      </details>
    </figure>
  );
}
