import type { Prisma, PrismaClient } from "../../src/generated/prisma/client";

/**
 * Missions of the demo seed, all invented. Stable ids, and no `faker` call:
 * it would shift the random values of the other seed data.
 */

type SeedTx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type Line = Pick<Prisma.MissionAttendanceUncheckedCreateInput, "state" | "role" | "minutes"> & {
  /** Position in `personIds`. */
  person: number;
};
type Plan = Pick<
  Prisma.MissionUncheckedCreateInput,
  "type" | "name" | "startTime" | "durationMinutes" | "place"
> & {
  key: string;
  /** Days from today. */
  days: number;
  cancelReason?: string;
  lines: Line[];
};

const DAY = 86_400_000;
const registered = (person: number): Line => ({ person, state: "REGISTERED" });
const present = (person: number): Line => ({ person, state: "PRESENT" });
const absent = (person: number): Line => ({ person, state: "ABSENT" });

const PLANS: Plan[] = [
  // Upcoming
  {
    key: "next_poste",
    days: 5,
    type: "POSTE",
    name: "Poste de secours de la course du parc",
    startTime: "08:00",
    durationMinutes: 480,
    place: "Parc municipal (fictif)",
    lines: [0, 1, 2, 3].map(registered),
  },
  {
    key: "next_reseau",
    days: 12,
    type: "RESEAU",
    name: "Réseau de secours du samedi",
    startTime: "19:00",
    durationMinutes: 720,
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
    durationMinutes: 510,
    place: "Gymnase (fictif)",
    lines: [1, 3, 6].map(registered),
  },
  // Past, one of each type
  {
    key: "past_poste",
    days: -14,
    type: "POSTE",
    name: "Poste de secours du marché de nuit",
    startTime: "18:00",
    durationMinutes: 360,
    place: "Place du marché (fictif)",
    lines: [
      present(0),
      { ...present(2), minutes: 180 },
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
    durationMinutes: 720,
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
    durationMinutes: 150,
    place: null,
    lines: [present(0), present(8)],
  },
  {
    key: "cancelled",
    days: 8,
    type: "POSTE",
    name: "Poste de secours du concert en plein air",
    startTime: "17:00",
    durationMinutes: 420,
    place: "Jardin public (fictif)",
    cancelReason: "Concert annulé par l'organisateur (fictif).",
    lines: [2, 8].map(registered),
  },
];

/** `personIds`: active volunteers only, at least nine. */
export async function seedMissions(
  tx: SeedTx,
  { today, personIds }: { today: Date; personIds: readonly string[] },
): Promise<void> {
  const at = (days: number) => new Date(today.getTime() + days * DAY);
  for (const { key, days, cancelReason, lines, ...fields } of PLANS) {
    const id = `seed_ms_${key}`;
    const mission = {
      ...fields,
      date: at(days),
      cancelledAt: cancelReason ? at(-2) : null,
      cancelledById: cancelReason ? "seed_user_topaze" : null,
      cancelReason: cancelReason ?? null,
    };
    await tx.mission.upsert({ where: { id }, create: { id, ...mission }, update: mission });
    for (const [i, { person, ...line }] of lines.entries()) {
      const personId = personIds[person];
      if (!personId) throw new Error("Pas assez de bénévoles actifs pour les missions du seed.");
      const lineId = `seed_ma_${key}_${String(i + 1)}`;
      const data = {
        role: "VOLUNTEER" as const,
        minutes: null,
        ...line,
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
}
