"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { chosenMark } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";
import { SectionIcon } from "./SectionIcon";
import { badgeLabel, sectionOf, type AllowedSection } from "./sections";
import { useBadges } from "./TodayBadge";
import type { SectionBadges } from "./types";

/**
 * Floating menu under 1024 px. Only the open section shows its word, from
 * 360 px; the other words stay for screen readers. On a very low screen (zoom
 * at 400 %) it no longer floats: it would hide a third of the page.
 */
export function BottomNav({
  sections,
  badges: given,
}: {
  sections: AllowedSection[];
  badges?: SectionBadges;
}) {
  const open = sectionOf(usePathname());
  const badges = useBadges(given);
  return (
    <nav
      aria-label="Navigation principale (mobile)"
      data-testid="bottom-nav"
      data-floating-nav=""
      className="fixed inset-x-0 bottom-[calc(18px+env(safe-area-inset-bottom))] z-40 mx-auto w-fit rounded-panel bg-surface shadow-[0_0_0_1.5px_var(--band),0_10px_28px_rgb(0_0_0/0.14)] lg:hidden [@media(max-height:320px)]:static [@media(max-height:320px)]:mb-[18px]"
    >
      <ul className="flex p-[5px]">
        {sections.map(({ key, label, href }) => {
          const active = key === open;
          const count = badges[key] ?? 0;
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-[46px] min-w-[46px] press items-center justify-center gap-2 rounded-control text-small font-semibold whitespace-nowrap text-ink focus-ring",
                  active
                    ? [chosenMark, "bg-action min-[360px]:pr-[18px] min-[360px]:pl-3.5"]
                    : "hover:bg-band",
                )}
              >
                <SectionIcon section={key} count={count} />
                <span className={active ? "max-[359px]:sr-only" : "sr-only"}>{label}</span>
                {count > 0 && <span className="sr-only">, {badgeLabel(key, count)}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
