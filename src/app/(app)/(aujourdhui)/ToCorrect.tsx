import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { AlertFilters } from "@/server/services/alerts";
import type { TodayCorrections } from "@/server/services/today";
import { CorrectionFilters, isFiltered, plainCorrectionsHref } from "./CorrectionFilters";
import { Corrections } from "./Corrections";

const things = (count: number) => `${String(count)} chose${count > 1 ? "s" : ""} à corriger`;

const linkClasses =
  "inline-flex min-h-11 items-center gap-2 self-start rounded-inner text-body font-medium text-ink underline-offset-4 focus-ring hover:underline";

/** « À corriger » on Ma liste: mine, by group. */
export function ToCorrect({
  corrections: { groups, mine },
  today,
}: {
  corrections: TodayCorrections;
  /** `AAAA-MM-JJ`. */
  today: string;
}) {
  return (
    <Card role="region" aria-labelledby="to-correct" className="flex flex-col gap-2">
      <CardTitle id="to-correct">À corriger</CardTitle>
      {mine > 0 && <p className="text-body text-ink">{things(mine)}</p>}
      <Corrections
        groups={groups}
        today={today}
        empty={<p className="text-body text-ink">Rien à corriger pour toi.</p>}
      />
      <Link href={plainCorrectionsHref(mine > 0 ? "mine" : "all")} className={linkClasses}>
        {mine > 0 ? "Filtrer ou tout voir" : "Voir toutes les fiches"}
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </Card>
  );
}

/**
 * `/?voir=corriger` (docs/alertes.md): « Pour moi » (default), what the actor's
 * functions follow and what nobody follows; « Toutes », or a rule, or a person:
 * everything that matches, told by a line or not.
 */
export function CorrectionsView({
  corrections: { groups, shown, personName, rules },
  today,
  filters,
}: {
  corrections: TodayCorrections;
  /** `AAAA-MM-JJ`. */
  today: string;
  filters: AlertFilters;
}) {
  return (
    <>
      <CorrectionFilters filters={filters} rules={rules} />
      <p className="text-body text-ink" role="status">
        {things(shown)}
        {personName ? ` pour ${personName}` : ""}
      </p>
      <Card className={groups.length === 0 ? "p-0 sm:p-0" : undefined}>
        <Corrections
          groups={groups}
          today={today}
          open={filters.code !== null || filters.personRef !== null}
          empty={
            <EmptyState
              icon={<ShieldCheck />}
              {...(filters.scope === "mine" && !isFiltered(filters)
                ? { title: "Rien à corriger pour toi" }
                : { title: "Rien ici", description: "Rien à corriger pour ces filtres." })}
              action={
                filters.scope === "mine" && (
                  <Button asChild>
                    <Link href={plainCorrectionsHref("all")}>Voir toutes les fiches</Link>
                  </Button>
                )
              }
            />
          }
        />
      </Card>
    </>
  );
}
