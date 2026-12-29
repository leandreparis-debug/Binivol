import { formatDate } from "@/lib/dates";

/** On the page of an archived person: she is out of the lists, her page stays open. */
export function ArchivedBanner({ since }: { since: Date }) {
  return (
    <p
      className="rounded-inner bg-veil px-4 py-3 text-small text-ink"
      data-testid="archived-banner"
    >
      <span className="font-medium">Fiche archivée</span> le {formatDate(since)}. Pour la voir dans
      l&apos;annuaire, coche « Inclure les personnes archivées ».
    </p>
  );
}
