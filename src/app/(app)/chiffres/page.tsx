import type { Metadata } from "next";
import { ChartColumn } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { requireActor } from "@/server/auth/actor";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { dashboardFor } from "@/server/services/dashboard";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { DashboardBlocks } from "./DashboardBlocks";
import { DlusDashboard } from "./DlusDashboard";

export const metadata: Metadata = { title: "Chiffres" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Chiffres: the DLUS dashboard (`?periode=` for its arrivals, 12 months when
 * the value is unknown), then one block per profile of the account.
 */
export default async function FiguresPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireActor();
  const db = getDb();
  const wanted = [(await searchParams).periode].flat()[0];
  const period = ARRIVAL_PERIODS.find((p) => p === wanted) ?? "12mois";
  const [blocks, dlus] = await Promise.all([
    dashboardFor(db, actor),
    canSome(actor, "dashboard.dlus.read") ? dlusDashboard(db, actor, { period }) : null,
  ]);
  return (
    <>
      <PageHeader title="Chiffres" />
      <div className="flex flex-col gap-8">
        {dlus && <DlusDashboard data={dlus} />}
        {/* One highlighted figure per screen: the DLUS one when it is shown. */}
        {blocks.length > 0 && <DashboardBlocks blocks={blocks} highlightFirst={!dlus} />}
        {!dlus && blocks.length === 0 && (
          <EmptyState
            icon={<ChartColumn />}
            title="Aucun chiffre à afficher"
            description="Les chiffres dépendent des profils de ton compte."
          />
        )}
      </div>
    </>
  );
}
