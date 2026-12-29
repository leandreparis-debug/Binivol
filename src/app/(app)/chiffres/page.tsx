import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import { getDb } from "@/server/db";
import { dashboardFor } from "@/server/services/dashboard";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { DashboardBlocks } from "./DashboardBlocks";
import { Strength } from "./Strength";

export const metadata: Metadata = { title: "Chiffres" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * « Effectifs », the first tab of « Chiffres »: `?periode=` for the arrivals
 * and the integration (12 months when the value is unknown), `?evolution=` for
 * the trend. The blocks by function of the account come after.
 */
export default async function FiguresPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("dashboard.dlus.read");
  const db = getDb();
  const raw = await searchParams;
  const [wanted, evolution] = [[raw.periode].flat()[0], [raw.evolution].flat()[0]];
  const period = ARRIVAL_PERIODS.find((p) => p === wanted) ?? "12mois";
  const [data, blocks] = await Promise.all([
    dlusDashboard(db, actor, { period, ...(evolution && { evolution }) }),
    dashboardFor(db, actor),
  ]);
  return (
    <>
      <PageHeader title="Chiffres" className="mb-5" />
      <div className="flex flex-col gap-8">
        <Strength data={data} />
        {/* One highlighted figure per screen: « Secouristes ». */}
        {blocks.length > 0 && <DashboardBlocks blocks={blocks} highlightFirst={false} />}
      </div>
    </>
  );
}
