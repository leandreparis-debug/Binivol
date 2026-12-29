import Link from "next/link";
import { CalendarHeart, Ellipsis, Heart, RefreshCw, Siren, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { EmptyState } from "@/components/ui/EmptyState";
import type { MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { formatDayWithWeekday } from "@/lib/dates";
import { MISSION_TYPE_LABELS } from "@/lib/labels";
import { formatMissionStart } from "@/lib/missions";
import type { MissionRow } from "@/server/services/missions";

const PATH = "/benevoles/missions";
/** Past missions shown at first, and added by each « Voir plus ». */
const PAST_STEP = 50;
const PAST_MAX = 5000;

const FILTERS: { type: MissionType | null; param: string | null; label: string }[] = [
  { type: null, param: null, label: "Tout" },
  { type: "POSTE", param: "poste", label: "Postes" },
  { type: "RESEAU", param: "reseau", label: "Réseaux" },
  { type: "URGENCE", param: "urgence", label: "Urgences" },
  { type: "AUTRE", param: "autre", label: "Autres" },
];

const TYPE_MARKS: Record<MissionType, { Icon: LucideIcon; tone: string }> = {
  POSTE: { Icon: Heart, tone: "bg-band" },
  RESEAU: { Icon: RefreshCw, tone: "bg-lilac" },
  URGENCE: { Icon: Siren, tone: "bg-sky" },
  AUTRE: { Icon: Ellipsis, tone: "bg-warn" },
};

/** `?type=` and `?passees=` of the address. Anything unknown means « Tout », 50 past. */
export function parseListQuery(raw: Record<string, string | string[] | undefined>): {
  type: MissionType | null;
  pastLimit: number;
} {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const param = first(raw.type);
  const past = Number(first(raw.passees));
  return {
    type: FILTERS.find((f) => f.param === param)?.type ?? null,
    pastLimit: Number.isInteger(past) ? Math.min(Math.max(past, PAST_STEP), PAST_MAX) : PAST_STEP,
  };
}

function listHref(type: MissionType | null, pastLimit?: number): string {
  const query = new URLSearchParams();
  const param = FILTERS.find((f) => f.type === type)?.param;
  if (param) query.set("type", param);
  if (pastLimit) query.set("passees", String(pastLimit));
  return query.size > 0 ? `${PATH}?${query.toString()}` : PATH;
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count > 1 ? "s" : ""}`;

/** The state of a mission, always in words. */
function stateWord({ status, registered, present }: MissionRow): string {
  switch (status) {
    case "CANCELLED":
      return "Annulée";
    case "TO_CONFIRM":
      return "Présences à confirmer";
    case "UPCOMING":
      return registered === 0 ? "Aucun inscrit" : plural(registered, "inscrit");
    case "DONE":
      return present === 0 ? "Aucun présent" : plural(present, "présent");
  }
}

function MissionLine({ mission }: { mission: MissionRow }) {
  const { Icon, tone } = TYPE_MARKS[mission.type];
  const day = formatDayWithWeekday(mission.date);
  const facts = [
    MISSION_TYPE_LABELS[mission.type],
    formatMissionStart(mission).toLowerCase(),
    mission.place,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="flex items-center gap-3 py-3">
      <span
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-ink",
          tone,
        )}
      >
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <Link
            href={`${PATH}/${mission.id}`}
            className="inline-flex min-h-11 items-center rounded-inner text-body font-semibold wrap-anywhere text-ink underline-offset-4 focus-ring hover:underline"
          >
            {mission.name}
          </Link>
          <p className="text-small wrap-anywhere text-ink-2">{facts}</p>
          <p className="text-small text-ink">{stateWord(mission)}</p>
        </div>
        {mission.status === "TO_CONFIRM" && (
          <Button asChild size="sm">
            <Link href={`${PATH}/${mission.id}`}>
              Confirmer
              <span className="sr-only">
                {" "}
                les présences : {mission.name}, {day}
              </span>
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}

function MissionSection({
  id,
  title,
  rows,
  empty,
  children,
}: {
  id: string;
  title: string;
  rows: MissionRow[];
  empty?: string;
  children?: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-1 text-section text-ink">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="py-2 text-body text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((mission) => (
            <MissionLine key={mission.id} mission={mission} />
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

export interface MissionListProps {
  toConfirm: MissionRow[];
  upcoming: MissionRow[];
  past: MissionRow[];
  morePast: boolean;
  type: MissionType | null;
  pastLimit: number;
}

/** The filters by type, then « À confirmer », « À venir » and « Passées ». */
export function MissionList({
  toConfirm,
  upcoming,
  past,
  morePast,
  type,
  pastLimit,
}: MissionListProps) {
  const empty = toConfirm.length + upcoming.length + past.length === 0;
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Type de mission" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.label}
            href={listHref(f.type)}
            aria-current={f.type === type ? "true" : undefined}
            className={filterClasses(f.type === type)}
          >
            <SteadyLabel>{f.label}</SteadyLabel>
          </Link>
        ))}
      </nav>
      {empty ? (
        <EmptyState
          icon={<CalendarHeart />}
          title={type ? "Aucune mission de ce type." : "Aucune mission pour l'instant."}
          description={type ? undefined : "Ajoute la première."}
        />
      ) : (
        <>
          {toConfirm.length > 0 && (
            <MissionSection id="missions-to-confirm" title="À confirmer" rows={toConfirm} />
          )}
          <MissionSection
            id="missions-upcoming"
            title="À venir"
            rows={upcoming}
            empty="Aucune mission à venir."
          />
          <MissionSection
            id="missions-past"
            title="Passées"
            rows={past}
            empty="Aucune mission passée."
          >
            {morePast && (
              <div className="mt-3 flex justify-center">
                <Button asChild variant="outline">
                  <Link href={listHref(type, pastLimit + PAST_STEP)} scroll={false}>
                    Voir plus
                  </Link>
                </Button>
              </div>
            )}
          </MissionSection>
        </>
      )}
    </div>
  );
}
