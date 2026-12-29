import type { MissionType } from "@/generated/prisma/enums";
import { MISSION_TYPE_FILTERS } from "@/lib/missions";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import {
  ACTIVITY_BANDS,
  type ActivityListQuery,
  type ActivityQuery,
  type ActivitySort,
  type ActivityView,
} from "@/server/services/activityFigures";

/** The addresses of « Activité » and of its lists: read and built here only. */

const PATH = "/chiffres/activite";

type RawParams = Record<string, string | string[] | undefined>;

export const ACTIVITY_SORTS: { tri: ActivitySort; label: string }[] = [
  { tri: "missions", label: "Missions" },
  { tri: "heures", label: "Heures" },
  { tri: "moins", label: "Moins actifs" },
];
const VIEWS: readonly ActivityView[] = [
  "missions",
  "personnes",
  "sans-mission",
  "absences",
  "stagiaires",
];

const first = (value: string | string[] | undefined) => [value].flat()[0];

/** `?periode=`, `?type=` and `?tri=`. Anything unknown means the default. */
export function parseActivityQuery(raw: RawParams): ActivityQuery {
  const [periode, type, tri] = [first(raw.periode), first(raw.type), first(raw.tri)];
  return {
    periode: ARRIVAL_PERIODS.find((p) => p === periode) ?? "12mois",
    type: MISSION_TYPE_FILTERS.find((f) => f.param === type)?.type ?? null,
    tri: ACTIVITY_SORTS.find((s) => s.tri === tri)?.tri ?? "missions",
  };
}

/** The same, with what the list shows. An unknown `?voir=` means the missions. */
export function parseActivityListQuery(raw: RawParams): ActivityListQuery {
  const [voir, mois, tranche] = [first(raw.voir), first(raw.mois), first(raw.tranche)];
  return {
    ...parseActivityQuery(raw),
    voir: VIEWS.find((v) => v === voir) ?? "missions",
    mois: mois && /^\d{4}-(0[1-9]|1[0-2])$/.test(mois) ? mois : null,
    personne: first(raw.personne) ?? null,
    tranche: ACTIVITY_BANDS.find((b) => b.param === tranche)?.param ?? null,
  };
}

/** `?retour=` when the user left the page on every type (a type has its own word). */
const RETURN_ALL = "tout";

/** The type to go back to: the one the user had, or the one of the list. */
export function parseReturnType(raw: RawParams): MissionType | null {
  const wanted = first(raw.retour);
  if (wanted === RETURN_ALL) return null;
  return MISSION_TYPE_FILTERS.find((f) => f.param === wanted)?.type ?? parseActivityQuery(raw).type;
}

function params({ periode, type, tri }: ActivityQuery): URLSearchParams {
  const query = new URLSearchParams({ periode });
  const param = MISSION_TYPE_FILTERS.find((f) => f.type === type)?.param;
  if (param) query.set("type", param);
  if (tri !== "missions") query.set("tri", tri);
  return query;
}

/** The missions of one type, whatever the type chosen, which the way back restores. */
export function typeListHref(q: ActivityQuery, type: MissionType): string {
  const href = activityListHref({ ...q, type }, "missions");
  if (q.type === type) return href;
  const back = MISSION_TYPE_FILTERS.find((f) => f.type === q.type)?.param ?? RETURN_ALL;
  return `${href}&retour=${back}`;
}

export function activityHref(q: ActivityQuery): string {
  return `${PATH}?${params(q).toString()}`;
}

/** The list behind a figure, with the period, the type and the order of the page. */
export function activityListHref(
  q: ActivityQuery,
  voir: ActivityView,
  only: { mois?: string; personne?: string; tranche?: string } = {},
): string {
  const query = params(q);
  query.set("voir", voir);
  for (const [key, value] of Object.entries(only)) query.set(key, value);
  return `${PATH}/liste?${query.toString()}`;
}
