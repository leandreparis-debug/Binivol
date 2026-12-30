"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { chosenMark, SteadyLabel } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";
import { SectionIcon } from "./SectionIcon";
import { badgeLabel, sectionOf, type AllowedSection } from "./sections";
import { useBadges } from "./TodayBadge";
import type { SectionBadges } from "./types";

/** Menu of the header, from 1024 px: a white pill, the open section in green, outlined and bolder. */
export function MainNav({
  sections,
  badges: given,
}: {
  sections: AllowedSection[];
  badges?: SectionBadges;
}) {
  const open = sectionOf(usePathname());
  const badges = useBadges(given);
  return (
    <nav aria-label="Navigation principale" className="hidden lg:block">
      <ul className="flex rounded-panel bg-surface p-[5px]">
        {sections.map(({ key, label, href }) => {
          const count = badges[key] ?? 0;
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={key === open ? "page" : undefined}
                className={cn(
                  "inline-flex h-[46px] items-center gap-2 rounded-control px-2 text-small font-semibold whitespace-nowrap text-ink focus-ring transition-colors duration-150 motion-reduce:transition-none xl:px-[18px] xl:text-body",
                  key === open ? [chosenMark, "bg-action"] : "hover:bg-band",
                )}
              >
                <SectionIcon section={key} count={count} />
                <SteadyLabel>{label}</SteadyLabel>
                {count > 0 && <span className="sr-only">, {badgeLabel(key, count)}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
