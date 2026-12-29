import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { formatDayWithWeekday } from "@/lib/dates";
import { MISSION_TYPE_LABELS } from "@/lib/labels";
import { formatDuration, MISSION_TYPE_FILTERS } from "@/lib/missions";
import { requirePageAccess } from "@/server/auth/page";
import { ARRIVAL_PERIOD_LABELS } from "@/server/dashboard/aggregates";
import { getDb } from "@/server/db";
import {
  ACTIVITY_BANDS,
  activityList,
  type ActivityList,
  type ActivityListQuery,
  type ActivityMission,
} from "@/server/services/activityFigures";
import { activityHref, parseActivityListQuery, parseReturnType } from "../query";
import { PersonName } from "../Ranking";

export const metadata: Metadata = { title: "Activité, la liste" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const count = (n: number, word: string) => `${String(n)} ${word}${n > 1 ? "s" : ""}`;
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
const monthFormat = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Name of the figure, as on the page before. */
function titleOf(q: ActivityListQuery, type: string | null): string {
  switch (q.voir) {
    case "missions":
      return type === "Autres" ? "Autres missions" : (type ?? "Missions");
    case "personnes": {
      const band = ACTIVITY_BANDS.find((b) => b.param === q.tranche);
      if (!band) return "Bénévoles venus";
      return `Personnes actives : ${band.label.toLowerCase()} mission${band.max > 0 ? "s" : ""}`;
    }
    case "sans-mission":
      return "Sans mission depuis 6 mois";
    case "absences":
      return "Absences";
    case "stagiaires":
      return "Stagiaires sur un poste";
  }
}

/** What narrows the list, except what the title already says. */
function scopeOf(q: ActivityListQuery, type: string | null, person: string | null): string {
  if (q.voir === "sans-mission") return "Personnes actives, arrivées depuis au moins 6 mois";
  const when =
    q.voir === "missions" && q.mois
      ? capital(monthFormat.format(new Date(`${q.mois}-01T00:00:00.000Z`)))
      : ARRIVAL_PERIOD_LABELS[q.periode];
  const typed = q.voir === "personnes" || q.voir === "absences" ? type : null;
  return [person, typed, when].filter(Boolean).join(", ");
}

function totalOf(q: ActivityListQuery, list: ActivityList): string {
  if (list.kind === "people") {
    return count(list.rows.length, q.voir === "stagiaires" ? "présence" : "personne");
  }
  if (q.voir === "absences") return count(sum(list.rows.map((m) => m.people)), "absence");
  const minutes = sum(list.rows.map((m) => m.minutes));
  return `${count(list.rows.length, "mission")}, ${formatDuration(minutes)}`;
}

/** « 4 présents, 32 h »; her hours alone in the list of one person; « 2 absents ». */
function missionDetail(q: ActivityListQuery, { people, minutes }: ActivityMission): string {
  if (q.voir === "absences") return count(people, "absent");
  if (q.personne) return formatDuration(minutes);
  return `${count(people, "présent")}, ${formatDuration(minutes)}`;
}

/** The list behind a figure of « Activité », with the same period and type. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("mission.manage");
  const raw = await searchParams;
  const query = parseActivityListQuery(raw);
  const list = await activityList(getDb(), actor, query);
  const type = query.type
    ? (MISSION_TYPE_FILTERS.find((f) => f.type === query.type)?.label ?? null)
    : null;
  const { periode, tri } = query;
  return (
    <>
      <BackLink href={activityHref({ periode, type: parseReturnType(raw), tri })}>
        Activité
      </BackLink>
      <PageHeader
        title={titleOf(query, type)}
        subtitle={scopeOf(query, type, list.kind === "missions" ? list.person : null)}
        className="mb-5"
      />
      {list.rows.length === 0 ? (
        <div className="flex flex-col gap-1 text-body">
          <p>
            {list.kind === "people"
              ? "Personne dans cette liste."
              : "Aucune mission dans cette liste."}
          </p>
          {list.kind === "people" && list.early && (
            <p>Ce chiffre commence 6 mois après la première mission notée.</p>
          )}
        </div>
      ) : (
        <>
          <p className="mb-2 text-body font-semibold">{totalOf(query, list)}</p>
          <ul className="flex max-w-3xl flex-col divide-y divide-line border-y border-line">
            {list.kind === "missions"
              ? list.rows.map((m) => (
                  <li key={m.id} className="py-2">
                    <Link
                      href={`/benevoles/missions/${m.id}`}
                      className="inline-flex min-h-11 items-center rounded-inner text-body font-semibold wrap-anywhere text-ink underline-offset-4 focus-ring hover:underline"
                    >
                      {m.name}
                    </Link>
                    <div className="flex flex-wrap justify-between gap-x-4 text-small">
                      <span>
                        {MISSION_TYPE_LABELS[m.type]}, {formatDayWithWeekday(m.date).toLowerCase()}
                      </span>
                      <span className="tabular-nums">{missionDetail(query, m)}</span>
                    </div>
                  </li>
                ))
              : list.rows.map((p, i) => (
                  // A trainee has one row per presence.
                  <li key={`${p.ref}-${String(i)}`} className="py-2">
                    <PersonName person={p} />
                    <p className="text-small tabular-nums">{p.detail}</p>
                    {p.types && <p className="text-small tabular-nums">{p.types}</p>}
                  </li>
                ))}
          </ul>
        </>
      )}
    </>
  );
}
