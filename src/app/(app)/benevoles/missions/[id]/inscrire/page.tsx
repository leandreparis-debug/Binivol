import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDayWithWeekday, toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { missionCandidates, missionDetail } from "@/server/services/missions";
import { AddPeopleForm } from "./AddPeopleForm";

export const metadata: Metadata = { title: "Ajouter des personnes" };
export const dynamic = "force-dynamic";

export default async function RegisterPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("mission.manage");
  const { id } = await params;
  if (!/^[a-z0-9_]{5,40}$/i.test(id)) notFound();
  const db = getDb();
  const [mission, people] = await Promise.all([
    missionDetail(db, actor, id),
    missionCandidates(db, actor, { missionId: id }),
  ]);
  if (!mission) notFound();
  if (mission.status === "CANCELLED") redirect(`/benevoles/missions/${id}`);
  return (
    <>
      <BackLink href={`/benevoles/missions/${id}`}>Retour à la mission</BackLink>
      <PageHeader
        title="Ajouter des personnes"
        subtitle={`${mission.name}, ${formatDayWithWeekday(mission.date).toLowerCase()}`}
        className="break-words"
      />
      {people.length === 0 ? (
        <EmptyState title="Tout le monde est déjà sur la liste." />
      ) : (
        <Card>
          <AddPeopleForm
            missionId={id}
            date={mission.date}
            people={people}
            today={isoDay(toParisDay())}
          />
        </Card>
      )}
    </>
  );
}
