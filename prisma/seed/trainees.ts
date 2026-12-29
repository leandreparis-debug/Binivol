import type { Prisma, PrismaClient } from "../../src/generated/prisma/client";

/**
 * Trainees of the demo seed, one per situation, all invented: volunteers who
 * already exist, no new person. Stable ids, and no `faker` call: it would shift
 * the random values of the other seed data. Runs after `seedMissions`.
 */

type SeedTx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type Module = "CRB" | "GQS" | "TCAU" | "TCAS";
interface Plan {
  key: string;
  /** Days from today: past, passed; to come, registered. */
  modules: Partial<Record<Module, number>>;
  gearPlanned?: number;
  gearDone?: number;
  /** As a trainee on a « poste » of `seedMissions`. */
  post?: "next_poste" | "past_poste";
  registeredForPse?: true;
}

const DAY = 86_400_000;
const refId = (code: string) => `seed_ref_${code.toLowerCase()}`;

/** Trainings of a long-standing volunteer that a newcomer cannot have. */
const NOT_YET = ["CRB", "GQS", "TCAU", "TCAS", "PSE", "FCPSE", "FPSE"];

/** Dates of the modules; the TCAU already has its own (`seed_session_tcau`, day 45). */
const SESSIONS: { code: Module; days: number }[] = [
  { code: "TCAS", days: 17 },
  { code: "GQS", days: 24 },
];

/** The last one is not a newcomer: her PSE expired. */
const PLANS: Plan[] = [
  { key: "start", modules: {} },
  { key: "modules", modules: { CRB: -60, GQS: 24, TCAU: 45, TCAS: 17 } },
  { key: "gear", modules: { CRB: -70, GQS: -50, TCAU: -40, TCAS: -30 }, gearPlanned: 6 },
  {
    key: "post",
    modules: { CRB: -75, GQS: -60, TCAU: -50, TCAS: 17 },
    gearPlanned: -22,
    gearDone: -20,
    post: "next_poste",
  },
  {
    key: "ready",
    modules: { CRB: -75, GQS: -70, TCAU: -60, TCAS: -40 },
    gearDone: -50,
    post: "past_poste",
  },
  // Registered before her TCAS was cancelled: « à vérifier ». She already has the TCAU.
  {
    key: "to_check",
    modules: { CRB: -85, GQS: -65 },
    gearDone: -45,
    post: "past_poste",
    registeredForPse: true,
  },
];

/**
 * `newcomerIds`: the five volunteers integrated lately, latest first. `returningId`: an
 * active volunteer whose PSE expired. `graduateId`: one with a dated PSE.
 */
export async function seedTrainees(
  tx: SeedTx,
  {
    today,
    newcomerIds,
    returningId,
    graduateId,
  }: {
    today: Date;
    newcomerIds: readonly string[];
    returningId: string;
    graduateId: string;
  },
): Promise<void> {
  const at = (days: number) => new Date(today.getTime() + days * DAY);
  await tx.trainingRecord.deleteMany({
    where: {
      personId: { in: [...newcomerIds] },
      referenceId: { in: NOT_YET.map(refId) },
      NOT: { id: { startsWith: "seed_tr_tt_" } },
    },
  });
  for (const { code, days } of SESSIONS) {
    const id = `seed_session_tt_${code.toLowerCase()}`;
    const session = {
      referenceId: refId(code),
      startDate: at(days),
      endDate: at(days),
      place: "Locaux de l'unité locale, Versailles",
    };
    await tx.trainingSession.upsert({ where: { id }, create: { id, ...session }, update: session });
  }

  const record = async (
    id: string,
    data: Omit<Prisma.TrainingRecordUncheckedCreateInput, "id">,
  ) => {
    await tx.trainingRecord.upsert({ where: { id }, create: { id, ...data }, update: data });
  };
  const track = async (key: string, data: Omit<Prisma.TraineeTrackUncheckedCreateInput, "id">) => {
    const id = `seed_tt_${key}`;
    await tx.traineeTrack.upsert({ where: { id }, create: { id, ...data }, update: data });
  };

  const personIds = [...newcomerIds.slice(0, PLANS.length - 1), returningId];
  for (const [i, plan] of PLANS.entries()) {
    const personId = personIds[i];
    if (!personId) throw new Error("Pas assez de bénévoles pour les stagiaires.");
    for (const [code, days] of Object.entries(plan.modules)) {
      const coming = days > 0;
      const session =
        code === "TCAU" ? "seed_session_tcau" : `seed_session_tt_${code.toLowerCase()}`;
      await record(`seed_tr_tt_${plan.key}_${code.toLowerCase()}`, {
        personId,
        referenceId: refId(code),
        sessionId: coming ? session : null,
        date: at(days),
        result: coming ? "REGISTERED" : "PASSED",
        place: "Unité locale de Versailles",
        comment: "Parcours de stagiaire (fictif).",
      });
    }
    if (plan.registeredForPse)
      await record(`seed_tr_tt_${plan.key}_pse`, {
        personId,
        referenceId: refId("PSE"),
        sessionId: "seed_session_pse",
        date: at(21),
        result: "REGISTERED",
        comment: "Parcours de stagiaire (fictif).",
      });
    if (plan.post) {
      const id = `seed_ma_tt_${plan.key}`;
      const line = {
        missionId: `seed_ms_${plan.post}`,
        personId,
        state: plan.post === "past_poste" ? ("PRESENT" as const) : ("REGISTERED" as const),
        role: "TRAINEE" as const,
      };
      await tx.missionAttendance.upsert({
        where: { id },
        create: { id, ...line },
        update: line,
      });
    }
    const { entryDate } = await tx.person.findUniqueOrThrow({
      where: { id: personId },
      select: { entryDate: true },
    });
    await track(plan.key, {
      personId,
      // From her NIVOL; the one who comes back for the PSE, much later.
      startedOn: personId === returningId || !entryDate ? at(-95) : entryDate,
      gearPlannedOn: plan.gearPlanned === undefined ? null : at(plan.gearPlanned),
      gearDoneOn: plan.gearDone === undefined ? null : at(plan.gearDone),
      endedOn: null,
      endReason: null,
    });
  }

  const pse = await tx.trainingRecord.findFirst({
    where: { personId: graduateId, referenceId: refId("PSE"), result: "PASSED" },
    select: { date: true },
  });
  if (!pse?.date) throw new Error("Le stagiaire diplômé du seed n'a pas de PSE daté.");
  const before = (days: number) => new Date((pse.date?.getTime() ?? 0) - days * DAY);
  await track("ended", {
    personId: graduateId,
    startedOn: before(150),
    gearPlannedOn: before(120),
    gearDoneOn: before(120),
    endedOn: pse.date,
    endReason: "PSE_OBTAINED",
  });
}
