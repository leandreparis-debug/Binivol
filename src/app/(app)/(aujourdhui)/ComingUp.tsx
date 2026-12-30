import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/Card";
import { formatDayInWords } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import type { ComingItem } from "@/server/services/today";

function dayText(iso: string, today: Date): string {
  if (iso === isoDay(today)) return "Aujourd'hui";
  const words = formatDayInWords(new Date(`${iso}T00:00:00.000Z`), today, { weekday: true });
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function details({ kind, registered }: ComingItem): string {
  const people =
    registered === 0
      ? "aucun inscrit"
      : `${String(registered)} inscrit${registered > 1 ? "s" : ""}`;
  if (kind === "TRAINING") return `Formation, ${people}`;
  return `${people.charAt(0).toUpperCase()}${people.slice(1)}`;
}

/** « À venir »: the next missions and training dates, to read only. */
export function ComingUp({ items, today }: { items: ComingItem[]; today: Date }) {
  return (
    <Card role="region" aria-labelledby="coming-up">
      <CardTitle id="coming-up" className="mb-2">
        À venir
      </CardTitle>
      {items.length === 0 ? (
        <p className="text-body text-ink">
          Aucune mission ni formation dans les deux semaines qui viennent.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {items.map((item) => (
            <li key={item.key} className="py-3 text-small text-ink first:pt-0 last:pb-0">
              <p className="font-semibold">{dayText(item.day, today)}</p>
              <Link
                href={item.href}
                className="inline-flex min-h-11 items-center rounded-inner text-body font-semibold wrap-anywhere underline-offset-4 focus-ring hover:underline"
              >
                {item.name}
              </Link>
              <p>{details(item)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
