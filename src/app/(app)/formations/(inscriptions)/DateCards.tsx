import Link from "next/link";
import { CalendarDays, Pencil, Users } from "lucide-react";
import { StatCard } from "@/components/ui/StatCard";
import { cn } from "@/lib/cn";
import { type DatesQuery, type DatesView, formationsHref } from "@/lib/trainingAddresses";

/**
 * The three counters of « Inscriptions ». The first two show their dates alone,
 * chosen they give all of them back; the third opens « À inscrire ». The date
 * chosen is let go: the other list may not hold it.
 */
export function DateCards({
  counts,
  query,
}: {
  counts: Record<DatesView | "waiting", number>;
  query: DatesQuery;
}) {
  const s = (n: number) => (n > 1 ? "s" : "");
  const filter = (view: DatesView) => ({
    href: formationsHref({ ...query, date: null, view: query.view === view ? null : view }),
    chosen: query.view === view,
  });
  const cards = [
    {
      ...filter("toEnter"),
      label: "Résultats",
      value: counts.toEnter,
      footer: `date${s(counts.toEnter)} à saisir`,
      icon: <Pencil />,
      tone: "salmon",
    },
    {
      ...filter("upcoming"),
      label: "À venir",
      value: counts.upcoming,
      footer: `prévue${s(counts.upcoming)}`,
      icon: <CalendarDays />,
      tone: "lilac",
    },
    {
      href: "/formations/a-inscrire",
      chosen: false,
      label: "À inscrire",
      value: counts.waiting,
      footer: `personne${s(counts.waiting)} en attente`,
      icon: <Users />,
      tone: "yellow",
    },
  ] as const;
  return (
    <nav aria-label="Choisir quoi afficher">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {cards.map(({ href, chosen, tone, ...card }) => (
          <li key={card.label} className="max-md:last:col-span-2">
            <Link
              href={href}
              // Another page starts at its top.
              scroll={card.label === "À inscrire"}
              aria-current={chosen ? "true" : undefined}
              className="block h-full press rounded-card focus-ring"
            >
              <StatCard
                {...card}
                iconTone={tone}
                variant={chosen ? "highlight" : "default"}
                className={cn(
                  "h-full tabular-nums",
                  // The mark of a chosen item: a thin ink outline and a bold label.
                  chosen && "outline-1 outline-ink [&>p:first-of-type]:font-bold",
                )}
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
