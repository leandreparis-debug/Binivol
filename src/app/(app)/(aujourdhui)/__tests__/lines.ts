import type { LineAction, LineGroup, LineKind, TodayLine } from "@/server/today";

/** Fictional lines for the tests of « Ma liste »; Friday 6 November 2026. */
export const TODAY = "2026-11-06";
const DAYS: Record<LineGroup, string> = {
  overdue: "2026-11-03",
  today: TODAY,
  week: "2026-11-07",
};

const line = (
  kind: LineKind,
  id: string,
  title: string,
  reason: string,
  action: LineAction,
  group: LineGroup,
): TodayLine => ({
  key: `${kind.toLowerCase()}:${id}`,
  kind,
  day: DAYS[group],
  group,
  title,
  reason,
  href: `/lien/${id}`,
  action,
  tells: [],
});

export const todo = (id: string, title: string, group: LineGroup = "today") =>
  line("TODO", id, title, "", { type: "todo", label: "Terminer", todoId: id }, group);

export const link = (id: string, title: string, group: LineGroup = "today") =>
  line(
    "ATTENDANCE",
    id,
    title,
    "3 présences à confirmer",
    { type: "link", label: "Confirmer", href: `/benevoles/missions/${id}` },
    group,
  );

export const point = (over: { id?: string } = {}): TodayLine =>
  line(
    "POINT",
    "p1",
    "Louise Martel",
    "Point annuel, avec toi",
    {
      type: "point",
      label: "Noter",
      point: {
        id: over.id ?? "f1",
        personId: "p1",
        ref: "P-00001",
        name: "Louise Martel",
        kind: "ANNUAL",
        scheduledAt: new Date("2026-11-03T00:00:00.000Z"),
        owner: "toi",
        phone: null,
        email: null,
        otherOpenAt: null,
      },
    },
    "overdue",
  );

export type ArrivalAction = Extract<LineAction, { type: "arrival" }>;
export const arrival = (over: Partial<ArrivalAction> = {}): TodayLine =>
  line(
    "ARRIVAL",
    "p2",
    "Ascelin Roche",
    "Rappeler pour la rencontre",
    {
      type: "arrival",
      label: "Appeler",
      candidacyId: "c1",
      ref: "P-00002",
      name: "Ascelin Roche",
      stage: "MEETING",
      phone: "0639980064",
      email: "ascelin@exemple.test",
      nextAction: "Rappeler pour la rencontre",
      followUpAt: "2026-11-03",
      ...over,
    },
    "overdue",
  );

export const result = (): TodayLine =>
  line(
    "RESULT",
    "s1",
    "Hugo Lambert",
    "PSE, résultat à saisir",
    {
      type: "result",
      label: "Valider",
      recordId: "r1",
      code: "PSE",
      name: "Hugo Lambert",
      start: "2026-11-02",
      day: "2026-11-03",
      comesBack: true,
    },
    "overdue",
  );

export const pause = (): TodayLine =>
  line(
    "PAUSE",
    "p4",
    "Lina Morel",
    "Retour de pause prévu mardi 3 novembre",
    {
      type: "pause",
      label: "Changer le statut",
      person: { id: "p4", status: "PAUSED", nivol: "00012345678A", legacyImport: false },
    },
    "overdue",
  );

export const gear = (): TodayLine =>
  line(
    "GEAR",
    "p5",
    "Noé Garnier",
    "Découverte du matériel",
    {
      type: "gear",
      label: "Valider",
      personId: "p5",
      ref: "P-00005",
      name: "Noé Garnier",
      plannedOn: "2026-11-03",
    },
    "overdue",
  );

export const countsOf = (lines: readonly TodayLine[]): Record<LineGroup, number> => {
  const count = (group: LineGroup) => lines.filter((l) => l.group === group).length;
  return { overdue: count("overdue"), today: count("today"), week: count("week") };
};
