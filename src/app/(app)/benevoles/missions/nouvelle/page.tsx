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

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** `?personne=P-00001`: she is chosen, first of the list. Somebody unknown or not offered is ignored. */
export default async function NewMissionPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("mission.manage");
  const { personne } = await searchParams;
  const all = await missionCandidates(getDb(), actor, {});
  const chosen = all.filter((p) => p.ref === personne);
  const people = [...chosen, ...all.filter((p) => p.ref !== personne)];
  return (
    <>
      <BackLink href="/benevoles/missions">Missions</BackLink>
      <PageHeader title="Nouvelle mission" />
      <Card>
        <MissionForm
          people={people}
          initialPersonIds={chosen.map((p) => p.id)}
          today={isoDay(toParisDay())}
        />
      </Card>
    </>
  );
}
