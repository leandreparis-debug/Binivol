import Link from "next/link";
import { CalendarDays, Clock, RefreshCw } from "lucide-react";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { StatCard } from "@/components/ui/StatCard";
import { cn } from "@/lib/cn";

const PATH = "/benevoles/suivi";
export const VIEWS = ["retard", "mois", "relancer"] as const;
export type View = (typeof VIEWS)[number];

/** Address of the page: one card chosen or none, points of everybody or mine, the whole of « À relancer ». */
export function followUpHref(view: View | null, mine: boolean, all = false): string {
  const query = new URLSearchParams({
    ...(view && { voir: view }),
    ...(mine && view !== "relancer" && { responsable: "moi" }),
    ...(all && { tous: "1" }),
  });
  return query.size > 0 ? `${PATH}?${query.toString()}` : PATH;
}

const CARDS = [
  {
    view: "retard",
    label: "En retard",
    footer: ["point à faire", "points à faire"],
    icon: Clock,
    tone: "salmon",
  },
  {
    view: "mois",
    label: "Ce mois",
    footer: ["point prévu", "points prévus"],
    icon: CalendarDays,
    tone: "lilac",
  },
  {
    view: "relancer",
    label: "À relancer",
    footer: ["peu ou pas vu", "peu ou pas vus"],
    icon: RefreshCw,
    tone: "yellow",
  },
] as const;

/**
 * The filters of « Suivi »: three figures (the chosen one shows all again), and
 * « Seulement avec moi », except on « À relancer » where nobody is assigned.
 */
export function FollowUpCards({
  counts,
  view,
  mine,
  all,
}: {
  counts: Record<View, number>;
  view: View | null;
  mine: boolean;
  all: boolean;
}) {
  return (
    <nav aria-label="Filtrer le suivi" className="mb-4">
      <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CARDS.map(({ view: key, label, footer, icon: Icon, tone }) => {
          const chosen = key === view;
          return (
            <Link
              key={key}
              href={followUpHref(chosen ? null : key, mine)}
              scroll={false}
              aria-current={chosen ? "page" : undefined}
              className={cn(
                "relative press rounded-card focus-ring max-sm:last:col-span-2",
                // The outline of a chosen item, over the white notch of the card.
                chosen &&
                  "after:pointer-events-none after:absolute after:inset-0 after:rounded-card after:inset-ring after:inset-ring-ink",
              )}
            >
              <StatCard
                label={label}
                value={counts[key]}
                footer={footer[counts[key] > 1 ? 1 : 0]}
                icon={<Icon />}
                iconTone={tone}
                variant={chosen ? "highlight" : "default"}
                className={cn("h-full", chosen && "[&>p]:font-bold")}
              />
            </Link>
          );
        })}
      </div>
      {view !== "relancer" && (
        <Link
          href={followUpHref(view, !mine, all)}
          scroll={false}
          aria-current={mine ? "page" : undefined}
          className={filterClasses(mine)}
        >
          <SteadyLabel>Seulement avec moi</SteadyLabel>
        </Link>
      )}
    </nav>
  );
}
