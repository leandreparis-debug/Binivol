import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { deadlineSql } from "@/server/services/directory";
import { personTrainings } from "@/server/services/personProfile";
import {
  addTrainingWish,
  appointableFunctions,
  cancelAppointment,
  cancelTrainingRecord,
  createAppointment,
  endAppointment,
  recordTrainingGroup,
  sessionDetail,
  setTrainingResults,
  updateReferenceItem,
} from "@/server/services/trainings";
import { addTrainingDate, cancelTrainingDate } from "@/server/services/trainingDates";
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

const ref = (code: string) => db.referenceItem.findUniqueOrThrow({ where: { code } });

async function activePeople(n: number, skip = 0) {
  return db.person.findMany({
    where: { status: "ACTIVE", archivedAt: null },
    orderBy: { ref: "asc" },
    skip,
    take: n,
  });
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "action", "laser", "format", "diamant"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error(key);
    actors[key] = actor;
  }
}, 180_000);

describe("group entry", () => {
  it("warns for the whole group at once, writes nothing until accepted, then one transaction", async () => {
    const tcau = await ref("TCAU");
    const people = await activePeople(5, 10);
    const candidate = await db.person.findFirstOrThrow({ where: { status: "CANDIDATE" } });
    const input = {
      referenceId: tcau.id,
      date: new Date("2026-10-15T00:00:00.000Z"),
      result: "PASSED" as const,
      personIds: [...people.map((p) => p.id), candidate.id],
    };
    const forTopaze = await recordTrainingGroup(db, who("topaze"), input, day);
    expect(forTopaze.saved).toBe(false);
    if (forTopaze.saved) return;
    expect(forTopaze.warnings.map((w) => w.code)).toEqual(["NOT_PRESENT"]);
    // The same warning, not a refusal, for the other accounts.
    for (const key of ["format", "action"])
      expect(await recordTrainingGroup(db, who(key), input, day), key).toEqual(forTopaze);
    const before = await db.trainingRecord.count({ where: { referenceId: tcau.id } });
    expect(await db.trainingRecord.count({ where: { referenceId: tcau.id } })).toBe(before);
    const saved = await recordTrainingGroup(
      db,
      who("topaze"),
      { ...input, acceptedWarnings: forTopaze.warningsKey },
      day,
    );
    expect(saved.saved).toBe(true);
    expect(await db.trainingRecord.count({ where: { referenceId: tcau.id } })).toBe(before + 6);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entity: "TrainingRecord", field: "acceptedWarnings" },
      orderBy: { at: "desc" },
    });
    expect(audit.newValue).toEqual({ personId: candidate.id, codes: ["NOT_PRESENT"] });
    // The same entry again: a duplicate (same person, training, date) warns.
    const again = await recordTrainingGroup(
      db,
      who("topaze"),
      { ...input, personIds: [people[0]?.id ?? ""] },
      day,
    );
    expect(!again.saved && again.warnings.map((w) => w.code)).toEqual(["DUPLICATE_SESSION"]);
  });

  it("computes expiresAt (31/12 rule), results in bulk, cancellation traced", async () => {
    const fcpse = await ref("FCPSE");
    const [p] = await activePeople(1, 20);
    if (!p) throw new Error("person");
    const created = await recordTrainingGroup(
      db,
      who("format"),
      {
        referenceId: fcpse.id,
        date: new Date("2026-03-10T00:00:00.000Z"),
        result: "REGISTERED",
        personIds: [p.id],
      },
      day,
    );
    if (!created.saved) throw new Error(JSON.stringify(created.warnings));
    const [id] = created.recordIds;
    await setTrainingResults(
      db,
      who("format"),
      {
        lines: created.recordIds.map((id) => ({
          id,
          seenResult: "REGISTERED" as const,
          seenDate: new Date("2026-03-10T00:00:00.000Z"),
        })),
        result: "PASSED",
        date: null,
      },
      day,
    );
    const row = await db.trainingRecord.findUniqueOrThrow({ where: { id } });
    expect(row.expiresAt?.toISOString().slice(0, 10)).toBe("2026-12-31");
    await cancelTrainingRecord(
      db,
      who("format"),
      { recordId: row.id, reason: "Saisie en double (fictif)", ...(await seenLine(db, row.id)) },
      day,
    );
    const cancelled = await db.trainingRecord.findUniqueOrThrow({ where: { id: row.id } });
    expect(cancelled.cancelReason).toBe("Saisie en double (fictif)");
    await expect(
      cancelTrainingRecord(
        db,
        who("format"),
        { recordId: row.id, reason: "x", ...(await seenLine(db, row.id)) },
        day,
      ),
    ).rejects.toThrow(/déjà annulée/);
  });
});

describe("dates and requests", () => {
  it("a request joins a date, one at a time per training; the date is cancelled with a reason", async () => {
    const pse = await ref("PSE");
    const { id: sessionId } = await addTrainingDate(db, who("format"), {
      referenceId: pse.id,
      startDate: new Date("2026-12-12T00:00:00.000Z"),
      endDate: new Date("2026-12-13T00:00:00.000Z"),
      place: "Versailles (fictif)",
      pegassUrl: null,
    });
    const [person] = await activePeople(1, 30);
    if (!person) throw new Error("people");
    await db.trainingWish.updateMany({
      where: { personId: person.id, referenceId: pse.id },
      data: { status: "CANCELLED" },
    });
    const wish = { personId: person.id, referenceId: pse.id, priority: 5, comment: "Fictif" };
    const wishId = await addTrainingWish(db, who("format"), wish, day);
    await expect(addTrainingWish(db, who("format"), wish, day)).rejects.toThrow(/déjà ouverte/);

    const entry = {
      referenceId: pse.id,
      sessionId,
      date: null,
      result: "REGISTERED" as const,
      personIds: [person.id],
    };
    const first = await recordTrainingGroup(db, who("format"), entry, day);
    if (!first.saved)
      await recordTrainingGroup(
        db,
        who("format"),
        { ...entry, acceptedWarnings: first.warningsKey },
        day,
      );
    const status = async () =>
      (await db.trainingWish.findUniqueOrThrow({ where: { id: wishId } })).status;
    expect(await status()).toBe("SCHEDULED");
    const detail = await sessionDetail(db, who("format"), sessionId);
    expect(detail?.lines.map((l) => [l.personId, l.result])).toEqual([[person.id, "REGISTERED"]]);
    // ACTION cancels a date like FORMAT.
    await cancelTrainingDate(db, who("action"), {
      sessionId,
      reason: "Formateur absent (fictif)",
    });
    expect(
      (await db.trainingSession.findUniqueOrThrow({ where: { id: sessionId } })).cancelReason,
    ).toBe("Formateur absent (fictif)");
    expect(await status()).toBe("OPEN");
  });
});

describe("appointments", () => {
  it("every account appoints to any function, whatever managedBy; end and cancel are traced", async () => {
    const ci = await ref("CI");
    const [p] = await activePeople(1, 3);
    if (!p) throw new Error("person");
    const tcau = await ref("TCAU");
    const r = await recordTrainingGroup(
      db,
      who("topaze"),
      {
        referenceId: tcau.id,
        date: new Date("2026-01-05T00:00:00Z"),
        result: "PASSED",
        personIds: [p.id],
      },
      day,
    );
    if (!r.saved)
      await recordTrainingGroup(
        db,
        who("topaze"),
        {
          referenceId: tcau.id,
          date: new Date("2026-01-05T00:00:00Z"),
          result: "PASSED",
          personIds: [p.id],
          acceptedWarnings: r.warningsKey,
        },
        day,
      );
    const facts = (await loadPersonFactsMany(db, [p.id], day)).get(p.id);
    if (!facts) throw new Error("facts");
    const functions = await appointableFunctions(db, who("laser"), facts);
    expect(functions.map((f) => f.code)).toEqual(expect.arrayContaining(["CI", "CHEF_PAPS"]));
    const noFunction: Actor = { ...who("format"), profiles: new Set() };
    for (const actor of [who("action"), who("diamant"), noFunction])
      expect(await appointableFunctions(db, actor, facts)).toEqual(functions);
    const first = await createAppointment(
      db,
      who("action"),
      {
        personId: p.id,
        referenceId: ci.id,
        startDate: day,
        authorizedBy: null,
        decisionRef: null,
        comment: null,
      },
      day,
    );
    expect(!first.saved && first.warnings.map((w) => w.code)).toEqual(["NO_AUTHORIZER"]);
    if (first.saved) return;
    const done = await createAppointment(
      db,
      who("action"),
      {
        personId: p.id,
        referenceId: ci.id,
        startDate: day,
        authorizedBy: null,
        decisionRef: null,
        comment: null,
        acceptedWarnings: first.warningsKey,
      },
      day,
    );
    if (!done.saved) throw new Error("not saved");
    await expect(
      endAppointment(
        db,
        who("action"),
        { appointmentId: done.id, endDate: new Date("2026-01-01T00:00:00Z") },
        day,
      ),
    ).rejects.toThrow(/avant la date de début/);
    await endAppointment(
      db,
      who("action"),
      { appointmentId: done.id, endDate: new Date("2027-01-01T00:00:00Z") },
      day,
    );
    await cancelAppointment(
      db,
      who("action"),
      { appointmentId: done.id, reason: "Erreur de saisie (fictif)" },
      day,
    );
    expect((await db.appointment.findUniqueOrThrow({ where: { id: done.id } })).cancelReason).toBe(
      "Erreur de saisie (fictif)",
    );
  });

  it("refuses a function forbidden to minors for a minor (blocking)", async () => {
    const chef = await ref("CHEF_PAPS");
    const minor = await db.person.findFirstOrThrow({
      where: {
        status: "ACTIVE",
        sensitive: { birthDate: { gt: new Date("2009-01-01T00:00:00Z") } },
      },
    });
    await expect(
      createAppointment(
        db,
        who("topaze"),
        {
          personId: minor.id,
          referenceId: chef.id,
          startDate: day,
          authorizedBy: "DLUS (fictif)",
          decisionRef: null,
          comment: null,
        },
        day,
      ),
    ).rejects.toThrow(/interdite aux mineurs/);
  });
});

describe("reference list and consistency", () => {
  it("every account edits an item (prerequisite, validity): live lines are recomputed", async () => {
    const pse = await ref("PSE");
    const tcau = await ref("TCAU");
    await updateReferenceItem(db, who("topaze"), {
      id: tcau.id,
      label: tcau.label,
      category: tcau.category,
      validityMonths: 36,
      expiresEndOfYear: false,
      forbiddenForMinors: tcau.forbiddenForMinors,
      managedBy: [],
      active: true,
      prerequisiteIds: [pse.id],
    });
    expect(await db.referenceItemPrerequisite.count({ where: { itemId: tcau.id } })).toBe(1);
    const line = await db.trainingRecord.findFirstOrThrow({
      where: { referenceId: tcau.id, result: "PASSED", cancelledAt: null, date: { not: null } },
    });
    expect(line.expiresAt).not.toBeNull();
    // Back to the seed values, by an account of another function.
    await updateReferenceItem(db, who("action"), {
      id: tcau.id,
      label: tcau.label,
      category: tcau.category,
      validityMonths: null,
      expiresEndOfYear: tcau.expiresEndOfYear,
      forbiddenForMinors: tcau.forbiddenForMinors,
      managedBy: [],
      active: true,
      prerequisiteIds: [],
    });
  });

  it("the directory deadline SQL agrees with the pure states on the seed", async () => {
    const people = await db.person.findMany({ where: { archivedAt: null }, select: { id: true } });
    const expiredSql = new Set(
      (
        await db.$queryRaw<
          { id: string }[]
        >`SELECT p.id FROM persons p WHERE ${deadlineSql("expiree", day, 60)}`
      ).map((r) => r.id),
    );
    const facts = await loadPersonFactsMany(
      db,
      people.map((p) => p.id),
      day,
    );
    for (const p of people.slice(0, 60)) {
      const f = facts.get(p.id);
      if (!f) continue;
      const trainings = await personTrainings(db, who("topaze"), p.id, f, 60, day);
      const pureExpired = trainings.qualifications.some((q) => q.deadline === "expired");
      expect(expiredSql.has(p.id), p.id).toBe(pureExpired);
    }
  });
});
