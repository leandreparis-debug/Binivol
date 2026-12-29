import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listMissions } from "@/server/services/missions";
import { MissionList, parseListQuery } from "./MissionList";

export const metadata: Metadata = { title: "Missions" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** « Missions », a tab of « Bénévoles »: postes, réseaux, urgences and the rest. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("mission.manage");
  const query = parseListQuery(await searchParams);
  const list = await listMissions(getDb(), actor, query);
  return (
    <>
      <PageHeader
        title="Bénévoles"
        subtitle="Postes, réseaux, urgences et autres missions."
        actions={
          <Button asChild>
            <Link href="/benevoles/missions/nouvelle">
              <Plus aria-hidden="true" className="size-5" />
              Ajouter une mission
            </Link>
          </Button>
        }
      />
      <MissionList {...list} {...query} />
    </>
  );
}
