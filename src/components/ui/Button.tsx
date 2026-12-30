import { forwardRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/cn";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "accent" | "soft" | "outline" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual role. `primary` (action green) is the default; `accent` looks the same. */
  variant?: ButtonVariant;
  /** `md` (46 px) is the default; `sm` (44 px, smaller text) is for rows of a list. */
  size?: ButtonSize;
  /** Disables the button, sets `aria-busy` and shows a spinner in place of the left icon. */
  loading?: boolean;
  /** Renders the child element instead of a `<button>` (Radix Slot), e.g. a Next `Link`. */
  asChild?: boolean;
  /** Icon placed before the label. */
  leftIcon?: React.ReactNode;
  /** Icon placed after the label. */
  rightIcon?: React.ReactNode;
}

export const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary: "bg-action text-ink hover:bg-action-hover active:bg-action",
  accent: "bg-action text-ink hover:bg-action-hover active:bg-action",
  soft: "bg-band text-ink hover:bg-action/45 active:bg-band",
  outline: "bg-surface text-ink border border-ink hover:bg-band active:bg-surface",
  ghost: "bg-transparent text-ink hover:bg-band active:bg-transparent",
};

export const buttonSizeClasses: Record<ButtonSize, string> = {
  sm: "h-11 max-sm:h-auto max-sm:min-h-11 px-4 text-small gap-1.5",
  md: "h-[46px] max-sm:h-auto max-sm:min-h-[46px] px-5 text-body gap-2",
  lg: "h-12 max-sm:h-auto max-sm:min-h-12 px-6 text-body gap-2",
};

export const buttonBaseClasses =
  "focus-ring inline-flex shrink-0 cursor-pointer select-none items-center justify-center rounded-control font-semibold text-center whitespace-nowrap max-sm:max-w-full max-sm:py-1 max-sm:whitespace-normal transition-[color,background-color,border-color,transform] duration-150 press disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none [&>svg]:shrink-0";

/**
 * A pill: `primary` black on the action green, `soft` on the pale green band,
 * `outline` white with a 1 px black border, `ghost` bare. Pressed: scale 0.97
 * (none under reduced motion). On a phone, a label wider than its container
 * wraps. Supports `asChild` to render a link.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    asChild = false,
    leftIcon,
    rightIcon,
    className,
    children,
    disabled,
    type,
    ...rest
  },
  ref,
) {
  const classes = cn(
    buttonBaseClasses,
    buttonVariantClasses[variant],
    buttonSizeClasses[size],
    className,
  );

  if (asChild) {
    return (
      <Slot ref={ref} className={classes} aria-busy={loading || undefined} {...rest}>
        {children}
      </Slot>
    );
  }

  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={classes}
      disabled={disabled ?? loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Spinner size={size === "sm" ? 14 : 16} />
      ) : (
        leftIcon && <span className="inline-flex shrink-0">{leftIcon}</span>
      )}
      {children}
      {rightIcon && !loading && <span className="inline-flex shrink-0">{rightIcon}</span>}
    </button>
  );
});
