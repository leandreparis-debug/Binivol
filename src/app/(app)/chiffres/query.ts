import type { ArrivalPeriod } from "@/server/dashboard/aggregates";

/** The address of « Effectifs ». `evolution`: the choice of the trend, unless it is the first one. */
export function strengthHref(period: ArrivalPeriod, evolution: string | null = null): string {
  const params = new URLSearchParams({ periode: period });
  if (evolution) params.set("evolution", evolution);
  return `/chiffres?${params.toString()}`;
}
