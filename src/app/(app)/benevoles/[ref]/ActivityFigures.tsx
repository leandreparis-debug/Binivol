import Link from "next/link";
import { MonthChart } from "@/components/ui/MonthChart";
import type { MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { formatDate, formatLongDate } from "@/lib/dates";
import { MISSION_ATTENDANCE_STATE_LABELS, MISSION_ROLE_LABELS } from "@/lib/labels";
import { formatDuration, MISSION_TYPE_FILTERS, organizerText } from "@/lib/missions";
import type { PersonActivity, PersonMission } from "@/server/services/missionActivity";
import { TYPE_MARKS } from "../missions/MissionList";
import { DetailLink, Section } from "./parts";

/* Her missions, on « Aperçu » and « Activité ». Every figure comes from `missionActivity.ts`. */

/** The four types, in the order of the filters of « Missions ». */
const TYPES = MISSION_TYPE_FILTERS.flatMap(({ type, label }) => (type ? [{ type, label }] : []));

const NONE = "Aucune mission pour l'instant.";

const number = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
/** In French, the plural starts at 2. */
const word = (n: number, singular: string) => (n >= 2 ? `${singular}s` : singular);
const missionsText = (n: number) => `${number(n)} ${word(n, "mission")}`;
const hoursText = (minutes: number) => `${number(minutes / 60)} ${word(minutes / 60, "heure")}`;

const lastText = ({ last }: PersonActivity) =>
  last && `Dernière mission le ${formatLongDate(last.date)}.`;

function TypeMark({ type }: { type: MissionType }) {
  const { Icon, tone } = TYPE_MARKS[type];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-ink",
        tone,
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}

/** No mission yet; `addHref`: « Ajouter une mission » of « Toutes les actions », when allowed. */
function NoMission({ addHref }: { addHref: string | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p>{NONE}</p>
      {addHref && (
        <Link
          href={addHref}
          className="inline-flex min-h-11 press items-center rounded-control border border-ink bg-surface px-5 font-medium focus-ring hover:bg-veil"
        >
          Ajouter une mission
        </Link>
      )}
    </div>
  );
}

/** « Activité » in « Aperçu »: two figures and the last mission. */
export function ActivitySummary({
  activity,
  href,
  addHref = null,
}: {
  activity: PersonActivity;
  href: string;
  addHref?: string | null;
}) {
  const { year, last } = activity;
  const hours = year.minutes / 60;
  return (
    <Section title="Activité" aside={<DetailLink href={href} label="Détail de l'activité" />}>
      {!last ? (
        <NoMission addHref={addHref} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {[[year.missions, "mission"] as const, [hours, "heure"] as const].map(([n, name]) => (
              <p key={name} className="flex flex-col">
                <span className="text-figure tabular-nums">{number(n)}</span>
                <span className="text-small">{word(n, name)}</span>
              </p>
            ))}
          </div>
          <p className="text-small">Sur 12 mois. {lastText(activity)}</p>
        </div>
      )}
    </Section>
  );
}

/** The 12 months of « Activité »: total, four types, months. `since`: first day missions were noted. */
export function ActivityFigures({
  activity,
  since,
  addHref = null,
}: {
  activity: PersonActivity;
  since: Date | null;
  addHref?: string | null;
}) {
  const { year, months, last, range } = activity;
  const title = last ? `${missionsText(year.missions)}, ${hoursText(year.minutes)}` : "Missions";
  return (
    <Section title={title}>
      <div className="flex flex-col gap-5">
        <div className="-mt-3 flex flex-col gap-1">
          {last ? <p>Sur 12 mois.</p> : <NoMission addHref={addHref} />}
          {last && year.missions === 0 && <p className="text-small">{lastText(activity)}</p>}
          {since && since > range.from && (
            <p className="text-small">Missions notées depuis le {formatDate(since)}.</p>
          )}
        </div>
        {year.missions > 0 && (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {TYPES.map(({ type, label }) => (
                <div key={type} className="relative flex min-h-11 flex-col justify-center pl-14">
                  <dt className="font-semibold">
                    <span className="absolute inset-y-0 left-0 flex items-center">
                      <TypeMark type={type} />
                    </span>
                    {label}
                  </dt>
                  <dd className="text-small tabular-nums">
                    {missionsText(year.byType[type])}, {hoursText(year.minutesByType[type])}
                  </dd>
                </div>
              ))}
            </dl>
            <MonthChart
              title="Missions par mois"
              series={TYPES.map((t) => t.label)}
              unit={["mission", "missions"]}
              months={months.map((m) => ({
                label: m.label,
                current: m.current,
                values: TYPES.map((t) => m.byType[t.type]),
              }))}
              height={150}
            />
          </>
        )}
      </div>
    </Section>
  );
}

/** « Dernières missions »: registered and absent ones included, told in words. */
export function LastMissions({
  missions,
  more,
  all,
  moreHref,
  today,
}: {
  missions: PersonMission[];
  /** There are older ones. */
  more: boolean;
  /** The longest list is shown already. */
  all: boolean;
  moreHref: string;
  today: Date;
}) {
  if (missions.length === 0) return null;
  return (
    <Section title="Dernières missions" id="missions" className="scroll-mt-4">
      <ul className="flex flex-col divide-y divide-line">
        {missions.map((m) => (
          <li key={m.missionId} className="flex items-start gap-3 py-3 first:pt-0">
            <TypeMark type={m.type} />
            <div className="min-w-0 flex-1">
              <Link
                href={`/benevoles/missions/${m.missionId}`}
                className="inline-flex min-h-11 items-center rounded-inner font-semibold wrap-anywhere underline-offset-4 focus-ring hover:underline"
              >
                {m.name}
              </Link>
              <p className="text-small">
                {formatLongDate(m.date)}
                {m.state !== "ABSENT" && `, ${formatDuration(m.minutes)}`}
              </p>
              {organizerText(m) && <p className="text-small">Pour : {organizerText(m)}</p>}
              <p className="text-small">
                Rôle : {m.preciseRole ?? MISSION_ROLE_LABELS[m.role].toLowerCase()}
              </p>
              {m.state !== "PRESENT" && (
                <p className="text-small font-semibold">
                  {/* Same rule as the « À confirmer » missions. */}
                  {m.state === "REGISTERED" && m.date <= today
                    ? "Présence à confirmer"
                    : MISSION_ATTENDANCE_STATE_LABELS[m.state]}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {more &&
        (all ? (
          <p className="pt-3 text-small">Les missions plus anciennes ne sont pas affichées.</p>
        ) : (
          <Link
            href={moreHref}
            aria-label="Voir plus de missions"
            className="mt-2 inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring"
          >
            Voir plus
          </Link>
        ))}
    </Section>
  );
}
