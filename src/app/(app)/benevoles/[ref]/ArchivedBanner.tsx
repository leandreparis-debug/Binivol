import Link from "next/link";
import { formatDate } from "@/lib/dates";
import { directoryHref, parseDirectoryQuery } from "@/lib/directoryFilters";

/** On the page of an archived person: she is out of the lists, her page stays open. */
export function ArchivedBanner({ since }: { since: Date }) {
  return (
    <p
      className="rounded-inner bg-veil px-4 py-3 text-small text-ink"
      data-testid="archived-banner"
    >
      <span className="font-medium">Fiche archivée</span> le {formatDate(since)}. Pour la voir dans
      l&apos;annuaire, choisis « Archivé » dans « Filtres ».{" "}
      <Link
        href={directoryHref(parseDirectoryQuery({ archives: "1" }))}
        className="inline-flex min-h-11 items-center rounded-control underline underline-offset-4 focus-ring"
      >
        Voir les personnes archivées
      </Link>
    </p>
  );
}
