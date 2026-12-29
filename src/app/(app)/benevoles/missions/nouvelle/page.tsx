import type { Metadata } from "next";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { missionCandidates } from "@/server/services/missions";
import { MissionForm } from "../MissionForm";

export const metadata: Metadata = { title: "Nouvelle mission" };
export const dynamic = "force-dynamic";

export default async function NewMissionPage() {
  const actor = await requirePageAccess("mission.manage");
  const people = await missionCandidates(getDb(), actor, {});
  return (
    <>
      <BackLink href="/benevoles/missions">Missions</BackLink>
      <PageHeader title="Nouvelle mission" />
      <Card>
        <MissionForm people={people} today={isoDay(toParisDay())} />
      </Card>
    </>
  );
}
