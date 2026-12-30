"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActivePath } from "@/components/layout/activePath";
import { cn } from "@/lib/cn";
import { SteadyLabel, tabClasses } from "./Chosen";

export interface SectionTabItem {
  href: string;
  label: string;
  /** Active on this exact path only (a section's first tab, whose sub-routes are other tabs). */
  exact?: boolean;
  /** Other addresses, with their sub-routes, where this tab is current. */
  also?: readonly string[];
}

export interface SectionTabsProps extends React.HTMLAttributes<HTMLElement> {
  items: SectionTabItem[];
  /** Accessible name of the `<nav>` (« Sections des formations »…). */
  label: string;
}

/**
 * Horizontal sub-navigation of a section (Formations, Rappels…): items on a
 * pale green rail, the active one white, outlined in ink, with `aria-current="page"`. On a phone
 * the tabs share the full width. Scrolls horizontally when space is short. The main
 * navigation is `MainNav` (from 1024 px) and `BottomNav` (below).
 */
export function SectionTabs({ items, label, className, ...rest }: SectionTabsProps) {
  const pathname = usePathname();
  // One tab only: of those matching the path, the longest href (/benevoles/missions over /benevoles).
  const [current] = items
    .filter(
      (i) =>
        (i.exact ? pathname === i.href : isActivePath(pathname, i.href)) ||
        i.also?.some((address) => isActivePath(pathname, address)),
    )
    .sort((a, b) => b.href.length - a.href.length);
  return (
    <nav
      aria-label={label}
      className={cn(
        "relative max-w-full [scrollbar-width:none] overflow-x-auto overscroll-x-contain rounded-[26px]",
        className,
      )}
      {...rest}
    >
      <ul className="flex w-max items-center gap-1 rounded-[26px] bg-band p-1 max-sm:min-w-full max-sm:gap-0.5">
        {items.map((item) => {
          const active = item === current;
          return (
            <li key={item.href} className="max-sm:grow">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={tabClasses(active)}
              >
                <SteadyLabel>{item.label}</SteadyLabel>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
