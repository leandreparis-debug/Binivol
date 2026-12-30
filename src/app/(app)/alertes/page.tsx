import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { StatusDot } from "@/components/ui/StatusDot";
import { alertKey } from "@/lib/status";
import {
  ALERT_PRIORITIES,
  ALERT_PRIORITY_LABELS,
  ALERT_RULES,
  shownAlertCodes,
} from "@/server/alerts/rules";
import { requireActor } from "@/server/auth/actor";
import { automationSettings } from "@/server/automationSettings";
import { getDb } from "@/server/db";
import { alertsPage, parseAlertFilters, type AlertFilters } from "@/server/services/alerts";

export const metadata: Metadata = { title: "Alertes" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const SCOPES = [
  { scope: "mine", label: "Pour moi" },
  { scope: "all", label: "Toutes" },
] as const;

/** Same filters in another scope. `pour` is written whenever leaving it out would change the scope. */
function alertsHref(filters: AlertFilters, scope: AlertFilters["scope"]): string {
  const query = new URLSearchParams();
  if (scope === "all") query.set("pour", "tous");
  else if (filters.code || filters.personRef) query.set("pour", "moi");
  if (filters.priority) query.set("priorite", filters.priority);
  if (filters.code) query.set("regle", filters.code);
  if (filters.ownCandidates) query.set("responsable", "moi");
  if (filters.personRef) query.set("personne", filters.personRef);
  return query.size > 0 ? `/alertes?${query.toString()}` : "/alertes";
}

/**
 * Alertes (step 12, docs/alertes.md): quality checks computed on the data of
 * the moment, by priority. « Pour moi » (default): what the actor's functions
 * follow, and what nobody follows; « Toutes »: everything. A click opens the
 * person at the right tab.
 */
export default async function AlertsPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireActor();
  const raw = await searchParams;
  const filters = parseAlertFilters({
    pour: first(raw.pour),
    priorite: first(raw.priorite),
    regle: first(raw.regle),
    responsable: first(raw.responsable),
    personne: first(raw.personne),
  });
  const result = await alertsPage(getDb(), actor, filters);
  if (!result) forbidden();
  const { alerts, total, personName } = result;
  const codes = shownAlertCodes((await automationSettings(getDb())).sensitiveErasure);
  const filtered = alerts.length !== total;
  return (
    <>
      <PageHeader
        title="Aujourd'hui"
        subtitle="Contrôles calculés sur les données du moment : une alerte disparaît dès que la donnée est corrigée."
      />
      <div className="flex flex-col gap-6">
        <nav aria-label="Alertes à afficher" className="flex flex-wrap gap-2">
          {SCOPES.map(({ scope, label }) => {
            const chosen = filters.scope === scope;
            return (
              <Link
                key={scope}
                href={alertsHref(filters, scope)}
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
              method="get"
              className="flex flex-wrap items-end gap-3"
              role="search"
              aria-label="Filtrer les alertes"
            >
              <input type="hidden" name="pour" value={filters.scope === "all" ? "tous" : "moi"} />
              {filters.personRef && (
                <input type="hidden" name="personne" value={filters.personRef} />
              )}
              <Field label="Priorité" htmlFor="alert-priority" className="min-w-40">
                <Select id="alert-priority" name="priorite" defaultValue={filters.priority ?? ""}>
                  <option value="">Toutes</option>
                  {ALERT_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {ALERT_PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Règle" htmlFor="alert-rule" className="min-w-56">
                <Select id="alert-rule" name="regle" defaultValue={filters.code ?? ""}>
                  <option value="">Toutes</option>
                  {codes.map((c) => (
                    <option key={c} value={c}>
                      {ALERT_RULES[c].label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Responsable" htmlFor="alert-owner" className="min-w-40">
                <Select
                  id="alert-owner"
                  name="responsable"
                  defaultValue={filters.ownCandidates ? "moi" : ""}
                >
                  <option value="">Tous</option>
                  <option value="moi">Mes candidats</option>
                </Select>
              </Field>
              <Button type="submit">Filtrer</Button>
              {(filtered || filters.personRef) && (
                <Link
                  href={filters.scope === "all" ? "/alertes?pour=tous" : "/alertes"}
                  className="inline-flex min-h-11 items-center px-2 text-body text-ink underline-offset-4 focus-ring hover:underline"
                >
                  Effacer les filtres
                </Link>
              )}
            </form>
          </CardContent>
        </Card>
        <p className="text-body text-ink" role="status">
          {alerts.length} alerte{alerts.length > 1 ? "s" : ""}
          {personName ? ` pour ${personName}` : ""}
          {filtered ? ` sur ${String(total)}` : ""}
        </p>
        {alerts.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck />}
            {...(filters.scope === "mine" && total === 0
              ? { title: "Rien pour toi en ce moment." }
              : { title: "Aucune alerte", description: "Rien à corriger pour ces filtres." })}
            action={
              filters.scope === "mine" && (
                <Button asChild>
                  <Link href="/alertes?pour=tous">Voir toutes les alertes</Link>
                </Button>
              )
            }
          />
        ) : (
          ALERT_PRIORITIES.map((priority) => {
            const group = alerts.filter((a) => a.priority === priority);
            if (group.length === 0) return null;
            return (
              <Card key={priority} data-testid={`alerts-${priority.toLowerCase()}`}>
                <CardHeader>
                  <CardTitle as="h2">
                    Priorité {ALERT_PRIORITY_LABELS[priority].toLowerCase()} ({group.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="flex flex-col divide-y divide-line">
                    {group.slice(0, 300).map((a, i) => (
                      <li
                        key={`${a.code}-${a.personId ?? a.subject}-${String(i)}`}
                        className="flex flex-wrap items-start justify-between gap-2 py-3"
                      >
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <Link
                            href={a.href}
                            className="inline-flex min-h-11 items-center text-body text-ink underline-offset-4 focus-ring hover:underline"
                          >
                            {a.subject}
                          </Link>
                          <span className="text-small text-ink-2">
                            {ALERT_RULES[a.code].label} · {a.message}
                          </span>
                        </span>
                        <span className="inline-flex min-h-11 items-center">
                          <StatusDot status={alertKey(a.priority)} />
                        </span>
                      </li>
                    ))}
                  </ul>
                  {group.length > 300 && (
                    <p className="pt-3 text-small text-muted">
                      300 premières sur {group.length} : affine les filtres.
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </>
  );
}
