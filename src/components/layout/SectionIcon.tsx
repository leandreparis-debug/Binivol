import { ChartColumn, GraduationCap, List, Route, Users, type LucideIcon } from "lucide-react";
import type { SectionKey } from "./sections";

const ICONS: Record<SectionKey, LucideIcon> = {
  aujourdhui: List,
  benevoles: Users,
  parcours: Route,
  formations: GraduationCap,
  chiffres: ChartColumn,
};

/** Icon of a section, with its count at the corner. The link says what the count means. */
export function SectionIcon({ section, count = 0 }: { section: SectionKey; count?: number }) {
  const Icon = ICONS[section];
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0">
      <Icon className="size-5" />
      {count > 0 && (
        <span className="absolute -top-2 -right-2.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-pill bg-danger-soft px-1 text-[11px] leading-none font-bold text-ink tabular-nums">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </span>
  );
}
