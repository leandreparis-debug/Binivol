"use client";

import { useId } from "react";
import { Field, Input } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { endsNextDay, engagementMinutes, formatDuration, SAME_HOURS } from "@/lib/missions";

/** The two hours as typed, « HH:MM » or empty. */
export interface TypedHours {
  start: string;
  end: string;
}

/** « 6 h 30 d'engagement ». */
export const engagementText = (minutes: number) => `${formatDuration(minutes)} d'engagement`;

/** Said while a length noted before the hours were asked is still the one that counts. */
export const oldLengthNote = (minutes: number) =>
  `Temps noté avant : ${formatDuration(minutes)}. Donne le début et la fin pour le remplacer.`;

/** What the two hours give: the commitment time, that they are the same, or `fallback`. */
function noteOf({ start, end }: TypedHours, fallback: string): string {
  const minutes = engagementMinutes(start, end);
  if (minutes !== null)
    return `${engagementText(minutes)}${endsNextDay(start, end) ? ", fin le lendemain" : ""}`;
  return start !== "" && start === end ? SAME_HOURS : fallback;
}

/** « Début » and « Fin », with the commitment time computed at once under them. */
export function HoursFields({
  value,
  onChange,
  errors,
  note,
  required = false,
  className,
}: {
  value: TypedHours;
  onChange: (value: TypedHours) => void;
  errors: { start?: string | undefined; end?: string | undefined };
  /** Said as long as the hours give no commitment time. */
  note: string;
  required?: boolean;
  className?: string;
}) {
  const noteId = useId();
  const computed = noteOf(value, note);
  // The refusal of the server already says it, under the field.
  const said = computed === errors.end ? "" : computed;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {(["start", "end"] as const).map((key) => {
          const error = errors[key];
          return (
            <Field
              key={key}
              label={key === "start" ? "Début" : "Fin"}
              required={required}
              className="min-w-0"
              {...(error && { error })}
            >
              <Input
                type="time"
                value={value[key]}
                aria-describedby={noteId}
                onChange={(e) => {
                  onChange({ ...value, [key]: e.target.value });
                }}
              />
            </Field>
          );
        })}
      </div>
      <p
        id={noteId}
        aria-live="polite"
        className={cn(
          "text-small text-ink",
          engagementMinutes(value.start, value.end) !== null && "font-semibold",
        )}
      >
        {said}
      </p>
    </div>
  );
}
