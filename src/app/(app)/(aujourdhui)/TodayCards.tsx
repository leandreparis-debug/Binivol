import Link from "next/link";
import { CalendarDays, Clock, Sun, TriangleAlert } from "lucide-react";
import { StatCard, type StatCardIconTone } from "@/components/ui/StatCard";
import { cn } from "@/lib/cn";
import { listHref, type ListView } from "@/lib/todayAddresses";
import { weekdayIndex } from "@/lib/todos";
import type { LineGroup } from "@/server/today";

const weekdayAndDay = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
});

export interface TodayCardsProps {
  /** Lines of each group, always without any filter. */
  counts: Record<LineGroup, number>;
  /** Things to correct; null for an account that sees none. */
  corrections: number | null;
  /** The card chosen, null for the whole list. */
  view: ListView | null;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
}

/**
 * The four counters of « Ma liste ». Each is a link that shows its lines alone;
 * chosen, it leads back to the whole list. The highlighted card is the chosen
 * one, otherwise « En retard ».
 */
export function TodayCards({ counts, corrections, view, today }: TodayCardsProps) {
  const cards: {
    view: ListView;
    label: string;
    value: number;
    footer: string;
    icon: React.ReactNode;
    tone: StatCardIconTone;
  }[] = [
    {
      view: "overdue",
      label: "En retard",
      value: counts.overdue,
      footer: "à traiter d'abord",
      icon: <Clock />,
      tone: "salmon",
    },
    {
      view: "today",
      label: "Aujourd'hui",
      value: counts.today,
      footer: weekdayAndDay.format(new Date(`${today}T00:00:00.000Z`)),
      icon: <Sun />,
      tone: "yellow",
    },
    {
      view: "week",
      label: "Semaine",
      value: counts.week,
      // On Sunday nothing is left of the week.
      footer: weekdayIndex(today) === 6 ? "finie ce soir" : "d'ici dimanche",
      icon: <CalendarDays />,
      tone: "lilac",
    },
  ];
  if (corrections !== null)
    cards.push({
      view: "corrections",
      label: "À corriger",
      value: corrections,
      // The words of the list: one person can have several.
      footer: `chose${corrections > 1 ? "s" : ""} à corriger`,
      icon: <TriangleAlert />,
      tone: "sky",
    });
  return (
    <nav aria-label="Choisir quoi afficher">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const chosen = card.view === view;
          return (
            <li key={card.view}>
              <Link
                href={listHref(chosen ? null : card.view)}
                scroll={false}
                aria-current={chosen ? "true" : undefined}
                className="block h-full rounded-card focus-ring"
              >
                <StatCard
                  label={card.label}
                  value={card.value}
                  footer={chosen ? "Tout revoir" : card.footer}
                  icon={card.icon}
                  iconTone={card.tone}
                  variant={card.view === (view ?? "overdue") ? "highlight" : "default"}
                  className={cn(
                    "h-full tabular-nums",
                    // The mark of a chosen item: a thin ink outline and a bold label.
                    chosen && "outline-1 outline-ink [&>p:first-of-type]:font-bold",
                  )}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
