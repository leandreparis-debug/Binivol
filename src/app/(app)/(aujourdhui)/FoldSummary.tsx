import { ChevronDown } from "lucide-react";

/** The line that opens a folded block of « Ma liste »; its `details` is a `group/fold`. */
export function FoldSummary({ count, children }: { count: number; children: string }) {
  return (
    <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-section text-ink focus-ring">
      {children}
      <span className="text-body font-normal text-muted tabular-nums">{count}</span>
      <ChevronDown
        aria-hidden="true"
        className="size-5 shrink-0 transition-transform group-open/fold:rotate-180 motion-reduce:transition-none"
      />
    </summary>
  );
}
