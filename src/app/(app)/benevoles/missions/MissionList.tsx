import Link from "next/link";
import { CalendarHeart, Ellipsis, Heart, RefreshCw, Siren, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { EmptyState } from "@/components/ui/EmptyState";
import type { MissionOrganizer, MissionType } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { formatDayWithWeekday } from "@/lib/dates";
import { MISSION_TYPE_LABELS } from "@/lib/labels";
import {
  formatMissionWhen,
  MISSION_ORGANIZER_FILTERS,
  MISSION_TYPE_FILTERS,
  organizerText,
} from "@/lib/missions";
import type { MissionRow } from "@/server/services/missions";

const PATH = "/benevoles/missions";
/** Past missions shown at first, and added by each « Voir plus ». */
const PAST_STEP = 50;
const PAST_MAX = 5000;

/** Icon and colour of a type, the same wherever missions are listed. */
export const TYPE_MARKS: Record<MissionType, { Icon: LucideIcon; tone: string }> = {
  POSTE: { Icon: Heart, tone: "bg-band" },
  RESEAU: { Icon: RefreshCw, tone: "bg-lilac" },
  URGENCE: { Icon: Siren, tone: "bg-sky" },
  AUTRE: { Icon: Ellipsis, tone: "bg-warn" },
};

/** The filters chosen; null = all of them. */
interface Filters {
  type: MissionType | null;
  organizer: MissionOrganizer | null;
}

/** `?type=`, `?pour=` and `?passees=` of the address. Anything unknown means everything, 50 past. */
export function parseListQuery(
  raw: Record<string, string | string[] | undefined>,
): Filters & { pastLimit: number } {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const param = first(raw.type);
  const organizer = first(raw.pour);
  const past = Number(first(raw.passees));
  return {
    type: MISSION_TYPE_FILTERS.find((f) => f.param === param)?.type ?? null,
    organizer: MISSION_ORGANIZER_FILTERS.find((f) => f.param === organizer)?.organizer ?? null,
    pastLimit: Number.isInteger(past) ? Math.min(Math.max(past, PAST_STEP), PAST_MAX) : PAST_STEP,
  };
}

function listHref({ type, organizer }: Filters, pastLimit?: number): string {
  const query = new URLSearchParams();
  const param = MISSION_TYPE_FILTERS.find((f) => f.type === type)?.param;
  if (param) query.set("type", param);
  const whose = MISSION_ORGANIZER_FILTERS.find((f) => f.organizer === organizer)?.param;
  if (whose) query.set("pour", whose);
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
    organizerText(mission),
    formatMissionWhen(mission).toLowerCase(),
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

/** One row of filters, named on screen: two rows have a word for « all ». */
function FilterRow({
  label,
  items,
}: {
  label: string;
  items: { label: string; href: string; chosen: boolean }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-small font-medium text-ink">
        {label}
      </span>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            aria-current={item.chosen ? "true" : undefined}
            className={filterClasses(item.chosen)}
          >
            <SteadyLabel>{item.label}</SteadyLabel>
          </Link>
        ))}
      </div>
    </nav>
  );
}

export interface MissionListProps extends Filters {
  toConfirm: MissionRow[];
  upcoming: MissionRow[];
  past: MissionRow[];
  morePast: boolean;
  pastLimit: number;
}

/** The filters by type and by organizer, then « À confirmer », « À venir » and « Passées ». */
export function MissionList({
  toConfirm,
  upcoming,
  past,
  morePast,
  type,
  organizer,
  pastLimit,
}: MissionListProps) {
  const empty = toConfirm.length + upcoming.length + past.length === 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <FilterRow
          label="Type de mission"
          items={MISSION_TYPE_FILTERS.map((f) => ({
            label: f.label,
            href: listHref({ type: f.type, organizer }),
            chosen: f.type === type,
          }))}
        />
        <FilterRow
          label="Pour"
          items={MISSION_ORGANIZER_FILTERS.map((f) => ({
            label: f.label,
            href: listHref({ type, organizer: f.organizer }),
            chosen: f.organizer === organizer,
          }))}
        />
      </div>
      {empty ? (
        <EmptyState
          icon={<CalendarHeart />}
          title={
            organizer
              ? "Aucune mission avec ces filtres."
              : type
                ? "Aucune mission de ce type."
                : "Aucune mission pour l'instant."
          }
          description={type || organizer ? undefined : "Ajoute la première."}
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
                  <Link href={listHref({ type, organizer }, pastLimit + PAST_STEP)} scroll={false}>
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
