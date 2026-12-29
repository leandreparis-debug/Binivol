import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { missionDetail } from "@/server/services/missions";
import { MissionForm } from "../../MissionForm";

export const metadata: Metadata = { title: "Modifier la mission" };
export const dynamic = "force-dynamic";

export default async function EditMissionPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("mission.manage");
  const { id } = await params;
  if (!/^[a-z0-9_]{5,40}$/i.test(id)) notFound();
  const detail = await missionDetail(getDb(), actor, id);
  if (!detail) notFound();
  if (detail.status === "CANCELLED") redirect(`/benevoles/missions/${id}`);
  // The names on the list are not needed by the form: they stay on the server.
  const { lines: _lines, ...mission } = detail;
  return (
    <>
      <BackLink href={`/benevoles/missions/${id}`}>Retour à la mission</BackLink>
      <PageHeader title="Modifier la mission" subtitle={mission.name} className="break-words" />
      <Card>
        <MissionForm mission={mission} today={isoDay(toParisDay())} />
      </Card>
    </>
  );
}
