"use client";

import { CopyEmails } from "@/components/person/CopyEmails";
import { Button } from "@/components/ui/Button";
import type { DirectoryQuery } from "@/lib/directoryFilters";
import { directoryExportHref } from "./exportHref";

/** « 3 personnes choisies, 1 sans e-mail » */
export function selectionText(people: readonly { email: string | null }[]): string {
  const s = people.length > 1 ? "s" : "";
  const without = people.filter((p) => !p.email).length;
  return `${String(people.length)} personne${s} choisie${s}${
    without > 0 ? `, ${String(without)} sans e-mail` : ""
  }`;
}

/** What to do with the people chosen in the list. On a computer only, like the boxes to tick. */
export function SelectionBar({
  people,
  query,
  onCancel,
}: {
  people: readonly { ref: string; email: string | null }[];
  query: DirectoryQuery;
  onCancel: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Personnes choisies"
      data-selection=""
      className="fixed bottom-6 left-1/2 z-40 hidden w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-sheet bg-ink py-2 pr-2 pl-6 text-white lg:flex"
    >
      <p className="mr-3 text-body font-semibold">{selectionText(people)}</p>
      <CopyEmails variant="primary" emails={people.flatMap((p) => (p.email ? [p.email] : []))} />
      <Button asChild variant="outline">
        <a
          href={directoryExportHref(
            query,
            people.map((p) => p.ref),
          )}
          download
        >
          Exporter
        </a>
      </Button>
      <Button variant="outline" onClick={onCancel}>
        Annuler
      </Button>
    </div>
  );
}
