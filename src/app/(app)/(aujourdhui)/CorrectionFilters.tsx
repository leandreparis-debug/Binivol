import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, Select } from "@/components/ui/Field";
import { correctionsHref } from "@/lib/todayAddresses";
import {
  ALERT_PRIORITIES,
  ALERT_PRIORITY_LABELS,
  ALERT_RULES,
  type AlertCode,
} from "@/server/alerts/rules";
import type { AlertFilters } from "@/server/services/alerts";

const SCOPES = [
  { scope: "mine", label: "Pour moi" },
  { scope: "all", label: "Toutes" },
] as const;

const NO_FILTER = { priority: null, code: null, ownCandidates: false, personRef: null };

/** « À corriger » without any filter, in one scope. */
export const plainCorrectionsHref = (scope: AlertFilters["scope"]) =>
  correctionsHref({ ...NO_FILTER, scope });

export const isFiltered = ({ priority, code, ownCandidates, personRef }: AlertFilters) =>
  priority !== null || code !== null || ownCandidates || personRef !== null;

/** « Pour moi » or « Toutes », then the priority, the rule and « Mes candidats ». */
export function CorrectionFilters({
  filters,
  rules,
}: {
  filters: AlertFilters;
  /** Those to choose from. */
  rules: readonly AlertCode[];
}) {
  return (
    <>
      <nav aria-label="Fiches à afficher" className="flex flex-wrap gap-2">
        {SCOPES.map(({ scope, label }) => {
          const chosen = filters.scope === scope;
          return (
            <Link
              key={scope}
              href={correctionsHref({ ...filters, scope })}
              aria-current={chosen ? "true" : undefined}
              className={filterClasses(chosen)}
            >
              <SteadyLabel>{label}</SteadyLabel>
            </Link>
          );
        })}
      </nav>
      <Card>
        <CardContent>
          <form
            // The fields are not controlled: another address starts from its own values.
            key={correctionsHref(filters)}
            method="get"
            className="flex flex-wrap items-end gap-3"
            role="search"
            aria-label="Filtrer les fiches à corriger"
          >
            <input type="hidden" name="voir" value="corriger" />
            <input type="hidden" name="pour" value={filters.scope === "all" ? "tous" : "moi"} />
            {filters.personRef && <input type="hidden" name="fiche" value={filters.personRef} />}
            <Field label="Priorité" htmlFor="correction-priority" className="min-w-40">
              <Select
                id="correction-priority"
                name="priorite"
                defaultValue={filters.priority ?? ""}
              >
                <option value="">Toutes</option>
                {ALERT_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {ALERT_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Règle" htmlFor="correction-rule" className="min-w-56">
              <Select id="correction-rule" name="regle" defaultValue={filters.code ?? ""}>
                <option value="">Toutes</option>
                {rules.map((c) => (
                  <option key={c} value={c}>
                    {ALERT_RULES[c].label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Responsable" htmlFor="correction-owner" className="min-w-40">
              <Select
                id="correction-owner"
                name="responsable"
                defaultValue={filters.ownCandidates ? "moi" : ""}
              >
                <option value="">Tous</option>
                <option value="moi">Mes candidats</option>
              </Select>
            </Field>
            <Button type="submit">Filtrer</Button>
            {isFiltered(filters) && (
              <Link
                href={plainCorrectionsHref(filters.scope)}
                className="inline-flex min-h-11 items-center rounded-inner px-2 text-body text-ink underline-offset-4 focus-ring hover:underline"
              >
                Effacer les filtres
              </Link>
            )}
          </form>
        </CardContent>
      </Card>
    </>
  );
}
