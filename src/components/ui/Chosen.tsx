import { cn } from "@/lib/cn";

/*
 * The chosen item among several: tab of a rail, filter of a list. The greens
 * and the white are too close to tell a state on their own, so the chosen item
 * also has a thin ink outline (inside, so nothing moves) and a bolder label.
 * The menu (`MainNav`, `BottomNav`) wears the same mark.
 * The focus ring is drawn outside, after a white gap: the two never mix.
 */
const base =
  "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-mark px-4 text-small text-ink focus-ring transition-colors duration-150 motion-reduce:transition-none";
export const chosenMark = "inset-ring inset-ring-ink font-bold";

/** Tab on the pale green rail (`SectionTabs`, `TabNav`): white once chosen. */
export function tabClasses(chosen: boolean): string {
  return cn(
    base,
    // Four tabs fit on a phone of 390 px, as on the mockups.
    "w-full justify-center whitespace-nowrap max-sm:px-2.5",
    chosen ? [chosenMark, "bg-surface"] : "font-medium hover:bg-action/45",
  );
}

/** Filter pill on a white page: pale green, action green once chosen. */
export function filterClasses(chosen: boolean): string {
  return cn(base, chosen ? [chosenMark, "bg-action"] : "bg-band font-medium hover:bg-action/45");
}

/**
 * Label of a tab or filter. A hidden bold copy (a pseudo-element, unknown to
 * screen readers) reserves the width, so choosing an item moves nothing.
 */
export function SteadyLabel({ children }: { children: string }) {
  return (
    <span
      data-label={children}
      className="inline-grid after:invisible after:col-start-1 after:row-start-1 after:font-bold after:content-[attr(data-label)]"
    >
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  );
}
