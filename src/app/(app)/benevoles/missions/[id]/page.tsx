import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, UserPlus } from "lucide-react";
import { BackLink } from "@/components/layout/BackLink";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { formatDayWithWeekday, toParisDay } from "@/lib/dates";
import { MISSION_ATTENDANCE_STATE_LABELS, MISSION_TYPE_LABELS } from "@/lib/labels";
import { formatDuration, type MissionStatus } from "@/lib/missions";
import type { Tone } from "@/lib/status";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { missionDetail } from "@/server/services/missions";
import { AttendanceForm } from "./AttendanceForm";
import { CancelMission } from "./CancelMission";

export const metadata: Metadata = { title: "Mission" };
export const dynamic = "force-dynamic";

const STATUS: Record<MissionStatus, { label: string; tone: Tone }> = {
  UPCOMING: { label: "À venir", tone: "neutral" },
  TO_CONFIRM: { label: "Présences à confirmer", tone: "warn" },
  DONE: { label: "Présences confirmées", tone: "ok" },
  CANCELLED: { label: "Annulée", tone: "danger" },
};

const count = (n: number, word: string) => (n > 0 ? `${String(n)} ${word}${n > 1 ? "s" : ""}` : "");

/** One mission: its facts, and who was there. */
export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("mission.manage");
  const { id } = await params;
  if (!/^[a-z0-9_]{5,40}$/i.test(id)) notFound();
  const today = toParisDay();
  const mission = await missionDetail(getDb(), actor, id, today);
  if (!mission) notFound();
  const cancelled = mission.status === "CANCELLED";
  const { label, tone } = STATUS[mission.status];
  const counts = [
    count(mission.registered, "inscrit"),
    count(mission.present, "présent"),
    count(mission.absent, "absent"),
  ].filter(Boolean);
  const facts = [
    ["Type", MISSION_TYPE_LABELS[mission.type]],
    [
      "Date",
      `${formatDayWithWeekday(mission.date)}${mission.startTime ? ` à ${mission.startTime}` : ""}`,
    ],
    ["Durée", formatDuration(mission.durationMinutes)],
    ["Lieu", mission.place],
    ["Motif de l'annulation", mission.cancelReason],
  ].filter(([, value]) => value);

  return (
    <>
      <BackLink href="/benevoles/missions">Missions</BackLink>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 text-title break-words text-ink sm:text-display">
            {mission.name}
          </h1>
          {!cancelled && (
            <Button asChild variant="soft">
              <Link href={`/benevoles/missions/${mission.id}/modifier`}>
                <Pencil className="size-4" aria-hidden="true" />
                Modifier
              </Link>
            </Button>
          )}
        </div>
        <Chip tone={tone} className="w-fit">
          {label}
        </Chip>
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {facts.map(([term, value]) => (
            <div key={term} className="min-w-0">
              <dt className="text-small text-ink">{term}</dt>
              <dd className="font-semibold break-words text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Card className="mt-6">
        <CardHeader className="flex-wrap">
          <div>
            <CardTitle as="h2">
              {mission.date < today ? "Qui était là ?" : "Qui est inscrit ?"}
            </CardTitle>
            {counts.length > 0 && <p className="text-small text-ink">{counts.join(", ")}</p>}
          </div>
          {!cancelled && (
            <Button asChild variant="soft">
              <Link href={`/benevoles/missions/${mission.id}/inscrire`}>
                <UserPlus className="size-4" aria-hidden="true" />
                Ajouter des personnes
              </Link>
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {mission.lines.length === 0 ? (
            <p>Personne sur la liste.</p>
          ) : cancelled ? (
            <ul className="flex flex-col divide-y divide-line">
              {mission.lines.map((line) => (
                <li key={line.id} className="flex items-center justify-between gap-4 py-1">
                  <Link
                    href={`/benevoles/${line.ref}`}
                    className="inline-flex min-h-11 items-center rounded-inner font-semibold text-ink underline-offset-4 focus-ring hover:underline"
                  >
                    {line.name}
                  </Link>
                  <span>{MISSION_ATTENDANCE_STATE_LABELS[line.state]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <AttendanceForm
              missionId={mission.id}
              durationMinutes={mission.durationMinutes}
              confirmable={mission.date <= today}
              lines={mission.lines}
            />
          )}
        </CardContent>
      </Card>
      {!cancelled && (
        <div className="mt-4 -ml-5">
          <CancelMission missionId={mission.id} />
        </div>
      )}
    </>
  );
}
