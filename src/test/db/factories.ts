import type { Prisma } from "@/generated/prisma/client";
import { toParisDay } from "@/lib/dates";
import type { Db, DbOrTx } from "@/server/db";

let counter = 0;

/** Synthetic NIVOL for tests (right format, starts with 999 to stand out). */
export function testNivol(): string {
  counter += 1;
  return `999${String(counter).padStart(8, "0")}T`;
}

/** Creates a person with sensible defaults (a candidate without NIVOL). */
export function makePerson(db: DbOrTx, data: Partial<Prisma.PersonUncheckedCreateInput> = {}) {
  counter += 1;
  return db.person.create({
    data: {
      firstName: `Test${counter}`,
      lastName: "Fictif",
      notes: "Donnée fictive (test)",
      ...data,
    },
  });
}

export function makeReference(
  db: DbOrTx,
  data: Partial<Prisma.ReferenceItemUncheckedCreateInput> = {},
) {
  counter += 1;
  return db.referenceItem.create({
    data: {
      code: `TEST_${counter}`,
      label: `Référence test ${counter}`,
      category: "AUTRE",
      kind: "TRAINING",
      ...data,
    },
  });
}

/** A « poste » of 8 hours, not cancelled, without anybody on the list. */
export function makeMission(db: DbOrTx, data: Partial<Prisma.MissionUncheckedCreateInput> = {}) {
  counter += 1;
  return db.mission.create({
    data: {
      type: "POSTE",
      name: `Mission test ${counter}`,
      date: new Date("2026-11-04T00:00:00.000Z"),
      durationMinutes: 480,
      ...data,
    },
  });
}

export function makeUser(db: Db, data: Partial<Prisma.UserUncheckedCreateInput> = {}) {
  counter += 1;
  return db.user.create({
    data: { email: `user${counter}@binivol.test`, name: `Utilisateur ${counter}`, ...data },
  });
}

/** An open track, started 30 days ago, nothing done. */
export function makeTrack(
  db: DbOrTx,
  data: Pick<Prisma.TraineeTrackUncheckedCreateInput, "personId"> &
    Partial<Prisma.TraineeTrackUncheckedCreateInput>,
) {
  return db.traineeTrack.create({
    data: { startedOn: new Date(toParisDay().getTime() - 30 * 86_400_000), ...data },
  });
}

/** A live comment of the journal of a person. */
export function makeComment(
  db: DbOrTx,
  data: Pick<Prisma.PersonCommentUncheckedCreateInput, "personId" | "authorId"> &
    Partial<Prisma.PersonCommentUncheckedCreateInput>,
) {
  counter += 1;
  return db.personComment.create({ data: { body: `Commentaire fictif ${counter}`, ...data } });
}

/** A training line as a page loaded just now would show it, for the writes that compare. */
export async function seenLine(db: DbOrTx, id: string) {
  const row = await db.trainingRecord.findUnique({ where: { id }, include: { session: true } });
  return {
    seenResult: row?.result ?? ("REGISTERED" as const),
    seenDate: row?.session?.startDate ?? row?.date ?? null,
  };
}
