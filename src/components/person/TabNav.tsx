import Link from "next/link";
import { cn } from "@/lib/cn";

export interface TabLink {
  key: string;
  label: string;
  href: string;
}

/**
 * Segmented navigation between the tabs of a page, kept in the URL
 * (`?onglet=`). Pale green rail; the active tab is white and carries `aria-current="page"`.
 */
export function TabNav({
  tabs,
  active,
  label,
}: {
  tabs: TabLink[];
  active: string;
  label: string;
}) {
  return (
    <nav
      aria-label={label}
      className="relative max-w-full [scrollbar-width:none] overflow-x-auto rounded-[26px]"
    >
      <ul className="flex w-max items-center gap-1 rounded-[26px] bg-band p-1 max-sm:min-w-full">
        {tabs.map((tab) => {
          const current = tab.key === active;
          return (
            <li key={tab.key} className="max-sm:grow">
              <Link
                href={tab.href}
                scroll={false}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex h-11 w-full items-center justify-center rounded-mark px-4 text-small font-semibold whitespace-nowrap text-ink focus-ring transition-colors duration-150 motion-reduce:transition-none",
                  current ? "bg-surface" : "hover:bg-action/45",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
