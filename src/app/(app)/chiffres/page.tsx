import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { requireActor } from "@/server/auth/actor";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { dashboardFor } from "@/server/services/dashboard";
import { dlusDashboard, listRecentEnrolments } from "@/server/services/dlusDashboard";
import { DashboardBlocks } from "./DashboardBlocks";
import { DlusDashboard } from "./DlusDashboard";

export const metadata: Metadata = { title: "Chiffres" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Chiffres: the DLUS dashboard (`?periode=` for its arrivals, 12 months when
 * the value is unknown) for everybody, then one block per function of the account.
 */
export default async function FiguresPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireActor();
  const db = getDb();
  const wanted = [(await searchParams).periode].flat()[0];
  const period = ARRIVAL_PERIODS.find((p) => p === wanted) ?? "12mois";
  const shown = canSome(actor, "dashboard.dlus.read");
  const [blocks, dlus, enrolments] = await Promise.all([
    dashboardFor(db, actor),
    shown ? dlusDashboard(db, actor, { period }) : null,
    shown ? listRecentEnrolments(db, actor, 10) : [],
  ]);
  return (
    <>
      <PageHeader title="Chiffres" />
      <div className="flex flex-col gap-8">
        {dlus && <DlusDashboard data={dlus} enrolments={enrolments} />}
        {/* One highlighted figure per screen: the DLUS one when it is shown. */}
        {blocks.length > 0 && <DashboardBlocks blocks={blocks} highlightFirst={!dlus} />}
      </div>
    </>
  );
}
