import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { activityFigures } from "@/server/services/activityFigures";
import { Activity } from "./Activity";
import { parseActivityQuery } from "./query";

export const metadata: Metadata = { title: "Activité" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** « Activité », the second tab of « Chiffres »: the missions done, and by whom. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("mission.manage");
  const query = parseActivityQuery(await searchParams);
  const data = await activityFigures(getDb(), actor, query);
  return (
    <>
      <PageHeader title="Chiffres" className="mb-5" />
      <Activity data={data} query={query} />
    </>
  );
}
