import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { isoDay } from "@/lib/todos";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { canSeeAlerts, parseAlertFilters, type AlertFilters } from "@/server/services/alerts";
import { todayCorrections, type todayLines } from "@/server/services/today";
import { CorrectionFilters, isFiltered, plainCorrectionsHref } from "./CorrectionFilters";
import { Corrections } from "./Corrections";

/** What « À corriger » needs of `todayLines`: what a line tells is not repeated. */
type Today = Pick<Awaited<ReturnType<typeof todayLines>>, "lines" | "context">;

const things = (count: number) => `${String(count)} chose${count > 1 ? "s" : ""} à corriger`;

const linkClasses =
  "inline-flex min-h-11 items-center gap-2 self-start rounded-inner text-body font-medium text-ink underline-offset-4 focus-ring hover:underline";

/**
 * « À corriger » on Ma liste: mine, by group. `quiet`, when nothing waits for
 * today: the counter only.
 */
export async function ToCorrect({
  actor,
  day,
  today,
  quiet,
}: {
  actor: Actor;
  day: Date;
  today: Today;
  quiet: boolean;
}) {
  const { groups, mine } = await todayCorrections(
    getDb(),
    actor,
    today.lines,
    parseAlertFilters({}),
    day,
    today.context,
  );
  return (
    <Card role="region" aria-labelledby="to-correct" className="flex flex-col gap-2">
      <CardTitle id="to-correct">À corriger</CardTitle>
      {mine > 0 && quiet ? (
        <Link href={plainCorrectionsHref("mine")} className={linkClasses}>
          {things(mine)}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      ) : (
        <>
          {mine > 0 && <p className="text-body text-ink">{things(mine)}</p>}
          <Corrections
            groups={groups}
            today={isoDay(day)}
            empty={<p className="text-body text-ink">Rien à corriger pour toi.</p>}
          />
          <Link href={plainCorrectionsHref(mine > 0 ? "mine" : "all")} className={linkClasses}>
            {mine > 0 ? "Filtrer ou tout voir" : "Voir toutes les fiches"}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </>
      )}
    </Card>
  );
}

/**
 * `/?voir=corriger` (docs/alertes.md): « Pour moi » (default), what the actor's
 * functions follow and what nobody follows; « Toutes », or a rule, or a person:
 * everything that matches, told by a line or not.
 */
export async function CorrectionsView({
  actor,
  day,
  today,
  filters,
}: {
  actor: Actor;
  day: Date;
  today: Today;
  filters: AlertFilters;
}) {
  if (!canSeeAlerts(actor)) forbidden();
  const { groups, shown, personName } = await todayCorrections(
    getDb(),
    actor,
    today.lines,
    filters,
    day,
    today.context,
  );
  return (
    <>
      <CorrectionFilters filters={filters} />
      <p className="text-body text-ink" role="status">
        {things(shown)}
        {personName ? ` pour ${personName}` : ""}
      </p>
      <Card className={groups.length === 0 ? "p-0 sm:p-0" : undefined}>
        <Corrections
          groups={groups}
          today={isoDay(day)}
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
