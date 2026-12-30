"use client";

import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";

/** A short single choice as pills of 44 px: real radio inputs, named after the person. */
export function Choices<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
  onBand = false,
  required = false,
  errorId,
}: {
  label: string;
  name: string;
  /** Null = nothing chosen yet. */
  value: T | null;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  /** On the pale green: the pills not chosen are white. */
  onBand?: boolean;
  required?: boolean;
  /** Id of the message when the choice is refused: the first pill then takes the focus. */
  errorId?: string | undefined;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-required={required || undefined}
      aria-describedby={errorId}
      className="flex shrink-0 flex-wrap gap-2"
    >
      {options.map(([option, text], i) => (
        <label
          key={option}
          className={cn(
            filterClasses(value === option),
            "relative press has-[:disabled]:cursor-default has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
            onBand && value !== option && "bg-surface",
          )}
        >
          <input
            type="radio"
            className="sr-only"
            name={name}
            value={option}
            data-wrong={errorId && i === 0 ? true : undefined}
            checked={value === option}
            onChange={() => {
              onChange(option);
            }}
          />
          <SteadyLabel>{text}</SteadyLabel>
        </label>
      ))}
    </div>
  );
}
