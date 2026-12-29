import { forwardRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/cn";

export type IconButtonVariant = "outline" | "surface" | "ink" | "accent";

export interface IconButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-label" | "children"
> {
  /** Accessible name — mandatory, the button has no visible text. */
  "aria-label": string;
  /** Visual role. Default `outline`. */
  variant?: IconButtonVariant;
  /** Renders the child element instead of a `<button>` (Radix Slot). */
  asChild?: boolean;
  /** The icon (a `lucide-react` icon, typically 20 px). */
  children: React.ReactNode;
}

const variantClasses: Record<IconButtonVariant, string> = {
  outline: "bg-surface text-ink border border-ink hover:bg-band",
  /** White disc without border, on the canvas (top bar). */
  surface: "bg-surface text-ink hover:bg-band",
  /** The main action of a row: same green as the primary button. */
  ink: "bg-action text-ink hover:bg-action-hover",
  accent: "bg-action text-ink hover:bg-action-hover",
};

/**
 * Round 44 × 44 px button for a single icon. `aria-label` is required by the type.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = "outline", asChild = false, className, children, type, ...rest },
  ref,
) {
  const classes = cn(
    "relative inline-flex size-11 shrink-0 press cursor-pointer items-center justify-center rounded-control focus-ring transition-[color,background-color,transform] duration-150 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
    variantClasses[variant],
    className,
  );
  if (asChild) {
    return (
      <Slot ref={ref} className={classes} {...rest}>
        {children}
      </Slot>
    );
  }
  return (
    <button ref={ref} type={type ?? "button"} className={classes} {...rest}>
      {children}
    </button>
  );
});
