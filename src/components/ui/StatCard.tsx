import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/cn";

export type StatCardVariant = "default" | "highlight";
export type StatCardIconTone = "salmon" | "yellow" | "lilac" | "sky" | "green";

export interface StatCardProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  /** Main value, rendered large with tabular figures. */
  value: React.ReactNode;
  /** Icon in a disc nested in the top right corner. */
  icon?: React.ReactNode;
  /** Colour of that disc: a mark, never the only signal. Default `lilac`. */
  iconTone?: StatCardIconTone;
  /** Variation shown in the footer pill, e.g. « +4 » or « −2 ». */
  delta?: string;
  /** Direction of the variation, which picks the pill colour. */
  deltaTone?: "up" | "down" | "neutral";
  /** Footer text, after the pill. */
  footer?: string;
  /**
   * Shows an arrow in the corner disc: the card is the content of a
   * link (the link itself is the caller's). Ignored when `icon` is given.
   */
  arrow?: boolean;
  /** Extra line under the footer (e.g. a status dot « 3 expirent sous 60 j »). */
  extra?: React.ReactNode;
  /**
   * `default` (pale green) or `highlight` (action green).
   * Rule: **one `highlight` per screen at most** — it marks the single figure that matters.
   */
  variant?: StatCardVariant;
}

const variantClasses: Record<StatCardVariant, string> = {
  default: "bg-band",
  highlight: "bg-action",
};

const iconToneClasses: Record<StatCardIconTone, string> = {
  salmon: "bg-danger-soft",
  yellow: "bg-warn-soft",
  lilac: "bg-lilac",
  sky: "bg-sky",
  green: "bg-action",
};

/** Quarter of a circle cut in white, which rounds the join between notch and card. */
const JOIN =
  "absolute size-3.5 bg-[radial-gradient(circle_at_0_100%,transparent_13.5px,var(--surface)_14px)]";

/** White notch in the top right corner with the icon disc in it (decorative). */
function Corner({ tone, children }: { tone: StatCardIconTone; children: React.ReactNode }) {
  return (
    <span aria-hidden="true" data-testid="corner" className="absolute top-0 right-0 size-[52px]">
      <span className="absolute inset-0 rounded-bl-[26px] bg-surface" />
      <span className={cn(JOIN, "top-0 right-full")} />
      <span className={cn(JOIN, "top-full right-0")} />
      <span
        className={cn(
          "absolute top-0 right-0 flex size-11 items-center justify-center rounded-pill text-ink [&>svg]:size-5",
          iconToneClasses[tone],
        )}
      >
        {children}
      </span>
    </span>
  );
}

/**
 * Key figure card, on a white page: label, big value, footer with a variation
 * pill, and the icon (or the arrow of a link) nested in the top right corner.
 */
export function StatCard({
  label,
  value,
  icon,
  iconTone = "lilac",
  delta,
  deltaTone = "neutral",
  footer,
  arrow = false,
  extra,
  variant = "default",
  className,
  ...rest
}: StatCardProps) {
  const mark = icon ?? (arrow ? <ArrowUpRight /> : null);
  return (
    <div
      className={cn(
        "relative flex min-h-28 flex-col rounded-card p-4 text-ink",
        variantClasses[variant],
        className,
      )}
      data-variant={variant}
      {...rest}
    >
      {mark && <Corner tone={iconTone}>{mark}</Corner>}
      <p className={cn("text-small font-medium", mark && "pr-11")}>{label}</p>
      <p className="mt-auto pt-1 font-display text-figure tabular-nums">{value}</p>
      {(delta ?? footer) && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-small">
          {delta && (
            <span
              className={cn(
                "inline-flex h-6 items-center rounded-pill px-2.5 font-semibold text-ink tabular-nums",
                deltaTone === "down" ? "bg-danger-soft" : "bg-surface",
              )}
            >
              {delta}
            </span>
          )}
          {footer && <span>{footer}</span>}
        </div>
      )}
      {extra && <div className="mt-2 text-small">{extra}</div>}
    </div>
  );
}
