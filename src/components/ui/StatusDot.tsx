import { cn } from "@/lib/cn";
import { getStatus, type Status, type Tone } from "@/lib/status";

export interface StatusDotProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** A volunteer status or a deadline status (see `src/lib/status.ts`). */
  status: Status;
  /** Overrides the default label (rarely needed). The label is never empty. */
  label?: string;
}

/** Drawn outside the dot, whose size does not change: the pale tones show on white. */
const DOT_OUTLINE = "ring-1 ring-ink";

export const dotToneClasses: Record<Tone, string> = {
  neutral: `${DOT_OUTLINE} bg-muted`,
  accent: `${DOT_OUTLINE} bg-accent`,
  ok: `${DOT_OUTLINE} bg-ok`,
  warn: `${DOT_OUTLINE} bg-warn`,
  danger: `${DOT_OUTLINE} bg-danger`,
  ink: `${DOT_OUTLINE} bg-ink`,
};

/**
 * Coloured dot **and** label. Covers volunteer statuses and deadline statuses.
 */
export function StatusDot({ status, label, className, ...rest }: StatusDotProps) {
  const meta = getStatus(status);
  return (
    <span
      className={cn("inline-flex items-center gap-2 text-small text-ink", className)}
      data-status={status}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={cn("size-2.5 shrink-0 rounded-pill", dotToneClasses[meta.tone])}
      />
      <span>{label ?? meta.label}</span>
    </span>
  );
}
