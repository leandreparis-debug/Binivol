import Link from "next/link";
import { Ambulance, BookOpen, Package, ShieldPlus } from "lucide-react";
import { StatCard } from "@/components/ui/StatCard";
import { cn } from "@/lib/cn";
import type { TraineeBoard } from "@/server/services/trainees";
import { traineesHref, type TraineesQuery } from "./query";

const CARDS = [
  {
    filter: "MODULES",
    label: "Tronc commun",
    footer: "à programmer",
    icon: BookOpen,
    tone: "lilac",
  },
  { filter: "GEAR", label: "Matériel", footer: "à découvrir", icon: Package, tone: "yellow" },
  { filter: "POST", label: "Poste", footer: "à trouver", icon: Ambulance, tone: "sky" },
  { filter: "PSE", label: "PSE", footer: "prêts ou inscrits", icon: ShieldPlus, tone: "green" },
] as const;

/** The four steps, each with its number. A card filters the list; the chosen one lifts the filter. */
export function TraineeCards({
  counts,
  query,
}: {
  counts: TraineeBoard["counts"];
  query: TraineesQuery;
}) {
  return (
    <nav aria-label="Filtrer les stagiaires" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {CARDS.map(({ filter, label, footer, icon: Icon, tone }) => {
        const chosen = query.filter === filter;
        return (
          <Link
            key={filter}
            href={traineesHref({ ...query, filter: chosen ? null : filter })}
            scroll={false}
            aria-current={chosen ? "page" : undefined}
            className={cn(
              "relative press rounded-card focus-ring",
              // The outline of a chosen item, over the white notch of the card.
              chosen &&
                "after:pointer-events-none after:absolute after:inset-0 after:rounded-card after:inset-ring after:inset-ring-ink",
            )}
          >
            <StatCard
              label={label}
              value={counts[filter]}
              footer={footer}
              icon={<Icon />}
              iconTone={tone}
              variant={chosen ? "highlight" : "default"}
              className={cn("h-full", chosen && "[&>p]:font-bold")}
            />
          </Link>
        );
      })}
    </nav>
  );
}
