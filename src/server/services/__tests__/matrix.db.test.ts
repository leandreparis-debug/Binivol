import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { matrixCellDetail, matrixView } from "@/server/services/matrix";
import {
  cancelTrainingRecord,
  recordTrainingGroup,
  setTrainingResults,
} from "@/server/services/trainings";
import { seenLine } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "action", "laser", "format", "format-gp", "diamant"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error(key);
    actors[key] = actor;
  }
}, 180_000);

describe("matrix: editable cells", () => {
  it("every account, even without a function, sees the same rows and may edit them all", async () => {
    const reference = await matrixView(db, who("topaze"), { category: null }, day);
    expect(reference.rows.length).toBeGreaterThan(0);
    expect(reference.rows.every((r) => r.canWrite)).toBe(true);
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    for (const actor of [...Object.values(actors), noFunction]) {
      const view = await matrixView(db, actor, { category: null }, day);
      expect(view.rows).toEqual(reference.rows);
    }
  });
});

describe("matrix: the lines of a cell", () => {
  it("adds, changes and removes a line; the cell follows; everything is audited", async () => {
    const view = await matrixView(db, who("format"), { category: null }, day);
    const ecg = await db.referenceItem.findUniqueOrThrow({ where: { code: "ECG" } });
    // A person without any ECG line yet.
    const lines = await db.trainingRecord.findMany({
      where: { referenceId: ecg.id },
      select: { personId: true },
    });
    const row = view.rows.find((r) => !lines.some((l) => l.personId === r.id));
    if (!row) throw new Error("no person without ECG");
    const cell = { personId: row.id, referenceId: ecg.id };

    const empty = await matrixCellDetail(db, who("format"), cell, day);
    expect(empty).toMatchObject({ canWrite: true, records: [], cell: { tone: "none" } });
    expect(empty.reference.code).toBe("ECG");

    // Add (accepting the warnings if any, like « Enregistrer quand même »).
    const input = {
      referenceId: ecg.id,
      date: new Date("2026-10-01T00:00:00.000Z"),
      result: "PASSED" as const,
      personIds: [row.id],
    };
    let added = await recordTrainingGroup(db, who("format"), input, day);
    if (!added.saved) {
      added = await recordTrainingGroup(
        db,
        who("format"),
        { ...input, acceptedWarnings: added.warningsKey },
        day,
      );
    }
    if (!added.saved) throw new Error("not saved");
    const [recordId] = added.recordIds;
    if (!recordId) throw new Error("no id");
    const afterAdd = await matrixCellDetail(db, who("format"), cell, day);
    expect(afterAdd.records).toMatchObject([
      { id: recordId, result: "PASSED", date: "2026-10-01" },
    ]);
    expect(afterAdd.cell.tone).toBe("ok");

    // Change: the result (expiry recomputed: no expiry for a failure).
    await setTrainingResults(
      db,
      who("format"),
      {
        lines: [{ id: recordId, seenResult: "PASSED", seenDate: input.date }],
        result: "FAILED",
        date: null,
      },
      day,
    );
    const afterChange = await matrixCellDetail(db, who("format"), cell, day);
    expect(afterChange.records).toMatchObject([
      { id: recordId, result: "FAILED", date: "2026-10-01", expiresAt: null },
    ]);
    expect(afterChange.cell.tone).toBe("none");

    // Remove: cancelled with a reason, never deleted, hidden from the cell.
    await cancelTrainingRecord(
      db,
      who("format"),
      { recordId, reason: "Saisie en double", ...(await seenLine(db, recordId)) },
      day,
    );
    expect((await matrixCellDetail(db, who("format"), cell, day)).records).toEqual([]);
    const kept = await db.trainingRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(kept.cancelReason).toBe("Saisie en double");

    const audit = await db.auditLog.findMany({
      where: { entity: "TrainingRecord", entityId: recordId },
      select: { action: true },
    });
    expect(new Set(audit.map((a) => a.action))).toEqual(new Set(["CREATE", "UPDATE", "CANCEL"]));
  });

  it("ACTION reads, adds and cancels a line like everybody", async () => {
    const view = await matrixView(db, who("action"), { category: null }, day);
    const row = view.rows[0];
    if (!row) throw new Error("nobody");
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const cell = { personId: row.id, referenceId: pse.id };
    const detail = await matrixCellDetail(db, who("action"), cell, day);
    expect(detail).toEqual(await matrixCellDetail(db, who("format"), cell, day));
    expect(detail.canWrite).toBe(true);
    const input = {
      referenceId: pse.id,
      date: day,
      result: "PASSED" as const,
      personIds: [row.id],
    };
    let added = await recordTrainingGroup(db, who("action"), input, day);
    if (!added.saved) {
      added = await recordTrainingGroup(
        db,
        who("action"),
        { ...input, acceptedWarnings: added.warningsKey },
        day,
      );
    }
    if (!added.saved) throw new Error("not saved");
    const [recordId] = added.recordIds;
    if (!recordId) throw new Error("no id");
    await cancelTrainingRecord(
      db,
      who("action"),
      { recordId, reason: "Essai", ...(await seenLine(db, recordId)) },
      day,
    );
    const line = await db.trainingRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(line.cancelReason).toBe("Essai");
  });

  it("opens the cell of a candidate, refuses a function instead of a training", async () => {
    const candidate = await db.person.findFirstOrThrow({ where: { status: "CANDIDATE" } });
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const cell = { personId: candidate.id, referenceId: pse.id };
    expect((await matrixCellDetail(db, who("format"), cell, day)).canWrite).toBe(true);
    const someone = (await matrixView(db, who("topaze"), { category: null }, day)).rows[0];
    const fn = await db.referenceItem.findUniqueOrThrow({ where: { code: "CHEF_PAPS" } });
    await expect(
      matrixCellDetail(db, who("topaze"), { personId: someone?.id ?? "", referenceId: fn.id }, day),
    ).rejects.toThrow("Formation introuvable.");
  });

  it("a registration left on a cancelled date: the opened cell says what the table says", async () => {
    const ecg = await db.referenceItem.findUniqueOrThrow({ where: { code: "ECG" } });
    const before = await matrixView(db, who("topaze"), { category: null }, day);
    const personId = before.rows[0]?.id ?? "";
    await db.trainingRecord.deleteMany({ where: { personId, referenceId: ecg.id } });
    const date = new Date("2026-11-20T00:00:00.000Z");
    const session = await db.trainingSession.create({
      data: { referenceId: ecg.id, startDate: date, cancelledAt: day },
    });
    const line = { personId, referenceId: ecg.id };
    await db.trainingRecord.createMany({
      data: [
        {
          ...line,
          result: "PASSED",
          date: new Date("2024-01-10T00:00:00.000Z"),
          expiresAt: new Date("2025-12-31T00:00:00.000Z"),
        },
        { ...line, result: "REGISTERED", date, sessionId: session.id },
      ],
    });
    const detail = await matrixCellDetail(db, who("topaze"), line, day);
    const view = await matrixView(db, who("topaze"), { category: null }, day);
    const column = view.columns.findIndex((c) => c.code === "ECG");
    expect(detail.cell).toEqual(view.rows.find((r) => r.id === personId)?.cells[column]);
    // The line itself stays listed: it can be cancelled there.
    expect(detail.records).toHaveLength(2);
  });
});
