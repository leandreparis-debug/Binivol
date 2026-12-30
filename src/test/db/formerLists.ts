import { alertsFor, type LoadedAlert } from "@/server/alerts/load";
import type { Db } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { matchesFilters, parseAlertFilters, personOfFilter } from "@/server/services/alerts";

/**
 * What the former page /alertes listed for an address, built from the parts
 * « À corriger » still uses: the reference its groups are compared with.
 */
export async function formerAlerts(
  db: Db,
  actor: Actor,
  address: Record<string, string | undefined>,
  day: Date,
): Promise<{ alerts: LoadedAlert[]; total: number; personName: string | null }> {
  const filters = parseAlertFilters(address);
  const person = await personOfFilter(db, filters);
  const all = await alertsFor(db, actor, {
    day,
    scope: filters.scope,
    ...(filters.personRef ? { personIds: person ? [person.id] : [] } : {}),
  });
  return {
    alerts: all.filter((a) => matchesFilters(a, filters, actor, person)),
    total: all.length,
    personName: person?.name ?? null,
  };
}
