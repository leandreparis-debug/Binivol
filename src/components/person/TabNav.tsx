import Link from "next/link";
import { SteadyLabel, tabClasses } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";

export interface TabLink {
  key: string;
  label: string;
  href: string;
}

/**
 * Segmented navigation between the tabs of a page, kept in the URL
 * (`?onglet=`). Pale green rail; the active tab is white, outlined in ink, and carries `aria-current="page"`.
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
                // The four tabs of a person hold on one line of a phone.
                className={cn(tabClasses(current), "max-sm:px-2.5")}
              >
                <SteadyLabel>{tab.label}</SteadyLabel>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
