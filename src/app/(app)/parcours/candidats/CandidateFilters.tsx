"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, Select } from "@/components/ui/Field";
import { candidatesHref, type CandidatesQuery } from "./query";

/** Filters of the candidates, kept in the address. The rare ones are folded. */
export function CandidateFilters({
  query,
  owner,
  sources,
}: {
  query: CandidatesQuery;
  /** Name behind `responsable=<id>`, in links already shared. */
  owner: string | null;
  sources: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const mine = query.responsable === "moi";
  const source =
    sources.find((s) => s.toLowerCase() === query.source?.toLowerCase()) ?? query.source;
  const pill = (label: string, chosen: boolean, change: Partial<CandidatesQuery>) => (
    <Link
      href={candidatesHref({ ...query, ...change })}
      scroll={false}
      aria-current={chosen ? "true" : undefined}
      className={filterClasses(chosen)}
    >
      <SteadyLabel>{label}</SteadyLabel>
    </Link>
  );
  return (
    <nav aria-label="Filtrer les candidats" className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        {pill("Seulement avec moi", mine, { responsable: mine ? null : "moi" })}
        {query.responsable &&
          !mine &&
          pill(`Avec ${owner ?? "quelqu'un d'autre"}`, true, { responsable: null })}
        {pill("Relances en retard", query.retard, { retard: !query.retard })}
      </div>
      <details open={query.gaia || query.abandons || query.source !== null}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-control text-small font-semibold text-ink underline underline-offset-4 focus-ring">
          Plus de filtres
        </summary>
        <div className="flex flex-col gap-3 pt-1">
          <div className="flex flex-wrap gap-2">
            {pill("À créer dans Gaia", query.gaia, { gaia: !query.gaia })}
            {pill("Avec les abandons", query.abandons, { abandons: !query.abandons })}
          </div>
          <Field label="Source" htmlFor="filtre-source">
            <Select
              id="filtre-source"
              value={source ?? ""}
              aria-busy={pending}
              onChange={(e) => {
                const href = candidatesHref({ ...query, source: e.target.value || null });
                startTransition(() => {
                  router.replace(href, { scroll: false });
                });
              }}
            >
              <option value="">Toutes</option>
              {source && !sources.includes(source) && <option value={source}>{source}</option>}
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </details>
    </nav>
  );
}
