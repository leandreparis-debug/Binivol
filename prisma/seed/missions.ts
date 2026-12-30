import type { Prisma, PrismaClient } from "../../src/generated/prisma/client";
import { engagementMinutes } from "../../src/lib/missions";

/**
 * Missions of the demo seed, all invented. Stable ids, and no `faker` call:
 * it would shift the random values of the other seed data.
 */

type SeedTx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type Line = Pick<
  Prisma.MissionAttendanceUncheckedCreateInput,
  "state" | "role" | "startTime" | "endTime"
> & {
  /** Position in `personIds`, or the person who left since. */
  person: number | "leaver";
};
type Plan = Pick<
  Prisma.MissionUncheckedCreateInput,
  "type" | "name" | "startTime" | "endTime" | "organizer" | "organizerOther" | "place"
> & {
  /** Only without hours, as missions were noted before. */
  durationMinutes?: number;
  key: string;
  /** Days from today, or the day the leaver left. */
  days: number | "leaver";
  cancelReason?: string;
  /** Account that created it: the presences to confirm are also hers. */
  createdBy?: string;
  lines: Line[];
};

const DAY = 86_400_000;
const registered = (person: Line["person"]): Line => ({ person, state: "REGISTERED" });
const present = (person: Line["person"]): Line => ({ person, state: "PRESENT" });
const absent = (person: Line["person"]): Line => ({ person, state: "ABSENT" });

const PLANS: Plan[] = [
  // Upcoming
  {
    key: "next_poste",
    days: 5,
    type: "POSTE",
    name: "Poste de secours de la course du parc",
    startTime: "08:00",
    endTime: "16:00",
    organizer: "AUTRE",
    organizerOther: "UL de Rivebelle (fictive)",
    place: "Parc municipal (fictif)",
    lines: [0, 1, 2, 3].map(registered),
  },
  {
    key: "next_reseau",
    days: 12,
    type: "RESEAU",
    name: "Réseau de secours du samedi",
    startTime: "19:00",
    endTime: "07:00",
    organizer: "DT78",
    place: "Local de l'unité (fictif)",
    lines: [4, 5].map(registered),
  },
  // To confirm: the day is past, everybody is still registered.
  {
    key: "to_confirm",
    days: -1,
    type: "POSTE",
    name: "Poste de secours du tournoi de judo",
    startTime: "09:00",
    endTime: "17:30",
    organizer: "UL_VERSAILLES",
    place: "Gymnase (fictif)",
    createdBy: "seed_user_laser",
    lines: [1, 3, 6].map(registered),
  },
  // Past, one of each type
  {
    key: "past_poste",
    days: -14,
    type: "POSTE",
    name: "Poste de secours du marché de nuit",
    startTime: "18:00",
    endTime: "00:00",
    organizer: "UL_VERSAILLES",
    place: "Place du marché (fictif)",
    lines: [
      present(0),
      { ...present(2), startTime: "18:00", endTime: "21:00" },
      { ...present(7), role: "TRAINEE" },
      absent(5),
    ],
  },
  {
    key: "past_reseau",
    days: -30,
    type: "RESEAU",
    name: "Réseau de secours du dimanche",
    startTime: "07:30",
    endTime: "19:30",
    organizer: "DT78",
    place: "Local de l'unité (fictif)",
    lines: [present(3), present(4), present(6)],
  },
  {
    key: "past_urgence",
    days: -45,
    type: "URGENCE",
    name: "Accueil après une inondation",
    startTime: null,
    durationMinutes: 300,
    place: "Salle des fêtes (fictif)",
    lines: [present(1), present(5)],
  },
  {
    key: "past_autre",
    days: -60,
    type: "AUTRE",
    name: "Rangement du local",
    startTime: "14:00",
    endTime: "16:30",
    organizer: "UL_VERSAILLES",
    place: null,
    lines: [present(0), present(8)],
  },
  // The months before. Person 9 has done nothing for 7 months.
  {
    key: "history_1",
    days: -75,
    type: "RESEAU",
    name: "Réseau de secours du vendredi",
    startTime: "19:00",
    endTime: "07:00",
    organizer: "DT78",
    place: "Local de l'unité (fictif)",
    lines: [0, 3, 4].map(present),
  },
  {
    key: "history_2",
    days: -100,
    type: "POSTE",
    name: "Poste de secours du cross des écoles",
    startTime: "08:30",
    endTime: "13:30",
    organizer: "AUTRE",
    organizerOther: "UL de Rivebelle (fictive)",
    place: "Stade (fictif)",
    lines: [1, 2, 6, 7].map(present),
  },
  {
    key: "history_3",
    days: -130,
    type: "POSTE",
    name: "Poste de secours du bal de quartier",
    startTime: "20:00",
    endTime: "02:00",
    organizer: "UL_VERSAILLES",
    place: "Place de la mairie (fictif)",
    lines: [0, 1, 5].map(present),
  },
  {
    key: "history_4",
    days: -160,
    type: "URGENCE",
    name: "Hébergement après un incendie",
    startTime: null,
    durationMinutes: 540,
    place: "Gymnase (fictif)",
    lines: [2, 3].map(present),
  },
  {
    key: "history_5",
    days: -190,
    type: "RESEAU",
    name: "Réseau de secours du matin",
    startTime: "07:30",
    endTime: "19:30",
    organizer: "DT78",
    place: "Local de l'unité (fictif)",
    lines: [4, 6, 8].map(present),
  },
  {
    key: "history_idle",
    days: -215,
    type: "POSTE",
    name: "Poste de secours de la brocante",
    startTime: "07:00",
    endTime: "17:00",
    organizer: "UL_VERSAILLES",
    place: "Centre-ville (fictif)",
    lines: [0, 7, 9].map(present),
  },
  {
    key: "history_6",
    days: -245,
    type: "AUTRE",
    name: "Inventaire du matériel",
    startTime: "10:00",
    endTime: "13:00",
    organizer: "UL_VERSAILLES",
    place: "Local de l'unité (fictif)",
    lines: [5, 8, 9].map(present),
  },
  {
    key: "history_7",
    days: -270,
    type: "RESEAU",
    name: "Réseau de secours du jeudi",
    startTime: "19:00",
    endTime: "07:00",
    organizer: "DT78",
    place: "Local de l'unité (fictif)",
    lines: [1, 3, 6].map(present),
  },
  {
    key: "history_8",
    days: -300,
    type: "POSTE",
    name: "Poste de secours du concert de chorales",
    startTime: "18:30",
    endTime: "23:00",
    organizer: "UL_VERSAILLES",
    place: "Salle des fêtes (fictif)",
    lines: [0, 2, 4, 5].map(present),
  },
  {
    key: "history_leaver",
    days: "leaver",
    type: "POSTE",
    name: "Poste de secours de la patinoire",
    startTime: "13:00",
    endTime: "18:30",
    organizer: "UL_VERSAILLES",
    place: "Patinoire (fictif)",
    lines: [present(0), present("leaver")],
  },
  {
    key: "cancelled",
    days: 8,
    type: "POSTE",
    name: "Poste de secours du concert en plein air",
    startTime: "17:00",
    endTime: "00:00",
    organizer: "UL_VERSAILLES",
    place: "Jardin public (fictif)",
    cancelReason: "Concert annulé par l'organisateur (fictif).",
    lines: [2, 8].map(registered),
  },
];

/** The commitment time of these hours; without them, the length given. */
function minutesOf({ startTime, endTime, durationMinutes }: Plan): number {
  const minutes = engagementMinutes(startTime, endTime) ?? durationMinutes;
  if (minutes === undefined) throw new Error("Une mission du seed n'a ni heures ni durée.");
  return minutes;
}

/**
 * `personIds`: active volunteers only, at least ten. `leaverId`: somebody who
 * left within the last 12 months.
 */
export async function seedMissions(
  tx: SeedTx,
  { today, personIds, leaverId }: { today: Date; personIds: readonly string[]; leaverId: string },
): Promise<void> {
  const at = (days: number) => new Date(today.getTime() + days * DAY);
  const leaver = await tx.person.findUniqueOrThrow({
    where: { id: leaverId },
    select: { leftAt: true },
  });
  if (!leaver.leftAt) throw new Error("La personne partie du seed n'a pas de date de départ.");
  for (const plan of PLANS) {
    const { key, days, cancelReason, createdBy, lines, ...fields } = plan;
    const id = `seed_ms_${key}`;
    const date = days === "leaver" ? leaver.leftAt : at(days);
    const mission = {
      endTime: null,
      organizer: null,
      organizerOther: null,
      ...fields,
      durationMinutes: minutesOf(plan),
      date,
      // Entered a week before, or a week ago: the demo has counted for almost a year.
      createdAt: new Date(Math.min(date.getTime(), today.getTime()) - 7 * DAY),
      cancelledAt: cancelReason ? at(-2) : null,
      cancelledById: cancelReason ? "seed_user_topaze" : null,
      cancelReason: cancelReason ?? null,
      createdById: createdBy ?? null,
    };
    await tx.mission.upsert({ where: { id }, create: { id, ...mission }, update: mission });
    for (const [i, { person, ...line }] of lines.entries()) {
      const personId = person === "leaver" ? leaverId : personIds[person];
      if (!personId) throw new Error("Pas assez de bénévoles actifs pour les missions du seed.");
      const lineId = `seed_ma_${key}_${String(i + 1)}`;
      const data = {
        role: "VOLUNTEER" as const,
        roleReferenceId: null,
        startTime: null,
        endTime: null,
        ...line,
        minutes: engagementMinutes(line.startTime, line.endTime),
        missionId: id,
        personId,
        removedAt: null,
        removedById: null,
      };
      await tx.missionAttendance.upsert({
        where: { id: lineId },
        create: { id: lineId, ...data },
        update: data,
      });
    }
  }
  await notePreciseRoles(tx);
}

/** The volunteers present at one mission each had a precise role: the last thing they can do. */
async function notePreciseRoles(tx: SeedTx): Promise<void> {
  // Read here only: Playwright loads this file for the accounts, and cannot load the client.
  const { preciseRolesOn } = await import("../../src/server/missionRoles");
  const mission = await tx.mission.findUniqueOrThrow({
    where: { id: "seed_ms_past_reseau" },
    select: { date: true, attendances: { where: { state: "PRESENT", role: "VOLUNTEER" } } },
  });
  const roles = await preciseRolesOn(
    tx,
    mission.attendances.map((l) => l.personId),
    mission.date,
  );
  for (const { id, personId } of mission.attendances) {
    const roleReferenceId = roles.get(personId)?.at(-1)?.id ?? null;
    await tx.missionAttendance.update({ where: { id }, data: { roleReferenceId } });
  }
}
