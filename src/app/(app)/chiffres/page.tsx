import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import { getDb } from "@/server/db";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { Strength } from "./Strength";

export const metadata: Metadata = { title: "Chiffres" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * « Effectifs », the first tab of « Chiffres »: `?periode=` for the arrivals
 * and the integration (12 months when the value is unknown), `?evolution=` for
 * the trend. The same page for every account.
 */
export default async function FiguresPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("dashboard.dlus.read");
  const raw = await searchParams;
  const [wanted, evolution] = [[raw.periode].flat()[0], [raw.evolution].flat()[0]];
  const period = ARRIVAL_PERIODS.find((p) => p === wanted) ?? "12mois";
  const data = await dlusDashboard(getDb(), actor, { period, ...(evolution && { evolution }) });
  return (
    <>
      <PageHeader title="Chiffres" className="mb-5" />
      <Strength data={data} />
    </>
  );
}
