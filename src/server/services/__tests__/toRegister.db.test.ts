import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import {
  addTrainingWish,
  cancelTrainingWish,
  createReferenceItem,
  recordTrainingGroup,
  referenceOptions,
  updateReferenceItem,
} from "@/server/services/trainings";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
let actor: Actor;

const ref = (code: string) => db.referenceItem.findUniqueOrThrow({ where: { code } });

const item = {
  code: "FICTIF_A",
  label: "Formation fictive A",
  category: "AUTRE" as const,
  validityMonths: 24,
  expiresEndOfYear: false,
  forbiddenForMinors: false,
  prerequisiteIds: [] as string[],
};

async function waitingFor(referenceId: string) {
  const groups = await loadTrainingNeeds(db, actor, day);
  return groups.find((g) => g.referenceId === referenceId)?.people ?? [];
}

/** A new training and two people who ask for it. */
async function twoRequests(code: string) {
  const referenceId = await createReferenceItem(db, actor, { ...item, code });
  const people = await db.person.findMany({
    where: { status: "ACTIVE", archivedAt: null },
    orderBy: { ref: "asc" },
    take: 2,
  });
  const wishIds = [];
  for (const p of people)
    wishIds.push(
      await addTrainingWish(
        db,
        actor,
        { personId: p.id, referenceId, priority: 0, comment: null },
        day,
      ),
    );
  return { referenceId, people, wishIds };
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("laser") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("laser");
  actor = loaded;
}, 180_000);

describe("add a training to the reference list", () => {
  it("adds it last, offers it in the forms, and audits it with its prerequisites", async () => {
    const psc = await ref("PSC");
    const id = await createReferenceItem(db, actor, { ...item, prerequisiteIds: [psc.id] });

    const trainings = await referenceOptions(db, { kind: "TRAINING" });
    expect(trainings.at(-1)).toMatchObject({
      id,
      code: "FICTIF_A",
      validityMonths: 24,
      active: true,
      prerequisites: [{ code: "PSC" }],
    });
    const logs = await db.auditLog.findMany({ where: { entity: "ReferenceItem", entityId: id } });
    expect(logs.some((l) => l.action === "CREATE")).toBe(true);
    expect(logs.some((l) => l.field === "prerequisites" && l.newValue !== null)).toBe(true);
  });

  it("refuses a code already used", async () => {
    await expect(createReferenceItem(db, actor, { ...item, code: "PSC" })).rejects.toThrow(
      "Ce code existe déjà.",
    );
  });

  it("refuses a code with other characters", async () => {
    await expect(createReferenceItem(db, actor, { ...item, code: "a b" })).rejects.toThrow(
      /Code invalide/,
    );
  });

  it("refuses a cycle of prerequisites, however long", async () => {
    const a = await createReferenceItem(db, actor, { ...item, code: "CYCLE_A" });
    const b = await createReferenceItem(db, actor, {
      ...item,
      code: "CYCLE_B",
      prerequisiteIds: [a],
    });
    const c = await createReferenceItem(db, actor, {
      ...item,
      code: "CYCLE_C",
      prerequisiteIds: [b],
    });
    const edit = {
      id: a,
      label: "Formation fictive A",
      category: "AUTRE" as const,
      validityMonths: null,
      expiresEndOfYear: false,
      forbiddenForMinors: false,
      managedBy: [],
      active: true,
    };
    for (const prerequisite of [b, c])
      await expect(
        updateReferenceItem(db, actor, { ...edit, prerequisiteIds: [prerequisite] }),
      ).rejects.toThrow("Ces prérequis tournent en boucle.");
    expect(await db.referenceItemPrerequisite.count({ where: { itemId: a } })).toBe(0);
  });
});

describe("« À inscrire »", () => {
  it("registering two people on a free date takes both out of the list", async () => {
    const { referenceId, people } = await twoRequests("FICTIF_DATE");
    expect(await waitingFor(referenceId)).toHaveLength(2);

    const input = {
      referenceId,
      date: new Date("2027-01-12T00:00:00.000Z"),
      result: "REGISTERED" as const,
      personIds: people.map((p) => p.id),
    };
    const first = await recordTrainingGroup(db, actor, input, day);
    if (!first.saved)
      await recordTrainingGroup(db, actor, { ...input, acceptedWarnings: first.warningsKey }, day);

    expect(await waitingFor(referenceId)).toEqual([]);
  });

  it("« Retirer la demande » cancels it, audited, and twice in a row does no harm", async () => {
    const { referenceId, wishIds } = await twoRequests("FICTIF_RETRAIT");
    const [wishId = ""] = wishIds;

    await cancelTrainingWish(db, actor, { wishId }, day);
    await cancelTrainingWish(db, actor, { wishId }, day);

    expect(await db.trainingWish.findUniqueOrThrow({ where: { id: wishId } })).toMatchObject({
      status: "CANCELLED",
      updatedById: actor.userId,
    });
    expect(await waitingFor(referenceId)).toHaveLength(1);
    const logs = await db.auditLog.findMany({
      where: { entity: "TrainingWish", entityId: wishId, field: "status" },
    });
    expect(logs).toHaveLength(1);
  });

  it("leaves a request already done as it is", async () => {
    const { wishIds } = await twoRequests("FICTIF_FAIT");
    const [wishId = ""] = wishIds;
    await db.trainingWish.update({ where: { id: wishId }, data: { status: "DONE" } });
    await cancelTrainingWish(db, actor, { wishId }, day);
    expect(await db.trainingWish.findUniqueOrThrow({ where: { id: wishId } })).toMatchObject({
      status: "DONE",
    });
  });

  it("refuses an unknown request", async () => {
    await expect(cancelTrainingWish(db, actor, { wishId: "inconnue" }, day)).rejects.toThrow(
      "Demande introuvable.",
    );
  });
});
