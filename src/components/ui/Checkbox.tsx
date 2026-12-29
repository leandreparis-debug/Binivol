import { forwardRef } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Visible label (mandatory). */
  label: React.ReactNode;
  /** Secondary line under the label. */
  hint?: string;
}

/**
 * The drawn box, right after a `peer` input it follows: black border, then a
 * black tick on the action green.
 */
export function CheckboxBox() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-[8px] border border-ink bg-surface text-ink transition-colors peer-checked:bg-action peer-focus-visible:ring-2 peer-focus-visible:ring-ink peer-focus-visible:ring-offset-2 motion-reduce:transition-none [&>svg]:hidden peer-checked:[&>svg]:block"
    >
      <Check className="size-4" strokeWidth={3} />
    </span>
  );
}

/**
 * Form checkbox: a real input, visually replaced, with its label. The whole
 * row is the click target (at least 44 px high).
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, hint, className, disabled, ...props },
  ref,
) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-3 rounded-inner px-2 py-1.5 hover:bg-veil",
        disabled && "cursor-not-allowed opacity-60 hover:bg-transparent",
        className,
      )}
    >
      <input ref={ref} type="checkbox" className="peer sr-only" disabled={disabled} {...props} />
      <CheckboxBox />
      <span className="flex flex-col">
        <span className="text-body text-ink">{label}</span>
        {hint && <span className="text-small text-muted">{hint}</span>}
      </span>
    </label>
  );
});
