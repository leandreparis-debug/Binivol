import { cn } from "@/lib/cn";
import type { ModuleStep } from "@/server/trainees";

const FILL: Record<ModuleStep["state"], string> = {
  DONE: "bg-action",
  PLANNED: "bg-hatch-accent",
  MISSING: "bg-band",
  TO_CONFIRM: "bg-band",
};

/** Mark of a step: full, hatched or pale. Decorative: its text is always beside. */
export function StepBar({ state, className }: { state: ModuleStep["state"]; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("h-2 w-[18px] shrink-0 rounded-pill", FILL[state], className)}
    />
  );
}

/** One segment per step of a track. */
export function StepBars({ states }: { states: ModuleStep["state"][] }) {
  return (
    <span aria-hidden="true" className="flex gap-[3px]">
      {states.map((state, i) => (
        <StepBar key={i} state={state} className="w-auto flex-1" />
      ))}
    </span>
  );
}
