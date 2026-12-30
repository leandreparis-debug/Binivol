import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { seedBase } from "../../../prisma/seed/index";
import { REFERENCE_ITEMS } from "../../../prisma/seed/referenceData";
import { makePerson, makeReference } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The data-only migration of lot 13, run again on the reference item of the previous version. */
const db = getTestDb();
const migrate = () =>
  db.$executeRawUnsafe(
    readFileSync("prisma/migrations/20270103100000_assistant_formation/migration.sql", "utf8"),
  );
const items = () => db.referenceItem.findMany({ orderBy: { code: "asc" } });

/** « Assistant de formation » as the previous seed wrote it, next to another function. */
async function previous() {
  await makeReference(db, { code: "CI", kind: "FUNCTION", managedBy: ["LASER"] });
  return makeReference(db, {
    code: "ASSIST_FORM",
    label: "Assistant de formation",
    note: "Hypothèse, absent de l'ancien classeur",
    category: "FORMATION_GP",
    kind: "FUNCTION",
    perimeters: ["FORMAT_GP"],
    managedBy: ["FORMAT_GP"],
  });
}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("migration assistant_formation", () => {
  it("makes it a training without appointer, and changes nothing else", async () => {
    const old = await previous();
    const before = await items();

    await migrate();

    const after = await items();
    expect(after).toEqual(
      before.map((item) =>
        item.id === old.id
          ? { ...item, kind: "TRAINING", managedBy: [], updatedAt: expect.any(Date) as Date }
          : item,
      ),
    );
    const seeded = REFERENCE_ITEMS.find((item) => item.code === "ASSIST_FORM");
    expect(after.find((item) => item.id === old.id)).toMatchObject(seeded ?? {});
    const logs = await db.auditLog.findMany({ orderBy: { field: "asc" } });
    expect(
      logs.map((l) => [l.actorLabel, l.entity, l.entityId, l.field, l.oldValue, l.newValue]),
    ).toEqual([
      ["Mise à jour", "ReferenceItem", old.id, "kind", "FUNCTION", "TRAINING"],
      ["Mise à jour", "ReferenceItem", old.id, "managedBy", ["FORMAT_GP"], []],
    ]);

    // Running it again changes nothing.
    await migrate();
    expect(await items()).toEqual(after);
    expect(await db.auditLog.count()).toBe(2);
  });

  it.each([null, new Date("2026-12-01T00:00:00.000Z")])(
    "touches nothing when somebody was appointed (cancelled: %s)",
    async (cancelledAt) => {
      const old = await previous();
      const { id: personId } = await makePerson(db, { status: "INACTIVE" });
      await db.appointment.create({
        data: {
          personId,
          referenceId: old.id,
          startDate: new Date("2026-11-01T00:00:00.000Z"),
          cancelledAt,
          ...(cancelledAt && { cancelReason: "Erreur (fictif)" }),
        },
      });
      const before = await items();
      await migrate();
      expect(await items()).toEqual(before);
      expect(await db.auditLog.count()).toBe(0);
    },
  );

  it("does nothing on an empty database, nor after the seed of this version", async () => {
    await migrate();
    expect(await items()).toEqual([]);
    await seedBase(db);
    const before = await items();
    const logs = await db.auditLog.count();
    await migrate();
    expect(await items()).toEqual(before);
    expect(await db.auditLog.count()).toBe(logs);
  });
});
