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

/** « B3 à vérifier »: the regular supervisors of minors there, not checked in the year. */
export async function peopleWithoutB3(db: Db, day: Date): Promise<string[]> {
  const year = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const people = await db.person.findMany({
    where: {
      regularMinorSupervisor: true,
      status: { in: ["ACTIVE", "PAUSED"] },
      archivedAt: null,
      OR: [
        { sensitive: null },
        { sensitive: { b3CheckedAt: null } },
        { sensitive: { b3CheckedAt: { lt: year } } },
      ],
    },
    select: { id: true },
  });
  return people.map((p) => p.id).sort();
}
