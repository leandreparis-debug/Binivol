import { beforeEach, describe, expect, it } from "vitest";
import { seedBase } from "../../../../prisma/seed/index";
import { finalizeSchema } from "@/lib/candidacyForms";
import { statusChangeSchema } from "@/lib/personForms";
import { withAudit } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { finalizeCandidacy, reengagePerson } from "@/server/services/candidacies";
import { undoFinalize } from "@/server/services/gaia";
import { changePersonStatus } from "@/server/services/personWrites";
import {
  openTraineeIds,
  pseGate,
  setGear,
  settleTrack,
  startTrack,
  stopTrack,
  traineeBoard,
  traineePage,
  type TrackEvent,
} from "@/server/services/trainees";
import {
  makeComment,
  makeMission,
  makePerson,
  makeTrack,
  makeUser,
  testNivol,
} from "@/test/db/factories";
import { saveGear } from "@/test/db/gear";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { toParisDay } from "@/lib/dates";

const db = getTestDb();
const today = toParisDay();
const plus = (days: number) => new Date(today.getTime() + days * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const ref = (code: string) => `seed_ref_${code.toLowerCase()}`;
let actor: Actor;

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  const user = await makeUser(db, { name: "Alix Fictive" });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("no actor");
  actor = loaded;
});

const volunteer = (data: Parameters<typeof makePerson>[1] = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...data });
const tracksOf = (personId: string) =>
  db.traineeTrack.findMany({ where: { personId }, orderBy: { createdAt: "asc" } });
const trackAudits = () => db.auditLog.count({ where: { entity: "TraineeTrack" } });
const record = (personId: string, code: string, data: object = {}) =>
  db.trainingRecord.create({
    data: { personId, referenceId: ref(code), result: "PASSED", date: plus(-30), ...data },
  });
const settle = (personId: string, event: TrackEvent, day = today) =>
  withAudit(db, { userId: actor.userId, label: actor.name }, (tx, audit) =>
    settleTrack(tx, audit, actor, personId, day, event),
  );

/** A candidate at « Création Gaia ». */
async function atGaia() {
  const person = await makePerson(db);
  const candidacy = await db.candidacy.create({ data: { personId: person.id, stage: "GAIA" } });
  return { personId: person.id, candidacyId: candidacy.id };
}
const finalise = (candidacyId: string, nivol = testNivol(), options = {}) =>
  finalizeCandidacy(
    db,
    actor,
    finalizeSchema.parse({ candidacyId, nivol, entryDate: iso(today) }),
    options,
  );
async function undo(personId: string, candidacyId: string) {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new Error("no facts");
  await undoFinalize(db, actor, facts, { candidacyId, reason: "Erreur de NIVOL" });
}
const leave = (personId: string) =>
  changePersonStatus(
    db,
    actor,
    statusChangeSchema.parse({
      personId,
      status: "LEFT",
      leftAt: iso(today),
      leftReason: "MOVED",
    }),
  );
const comeBack = (personId: string, status = "ACTIVE") =>
  changePersonStatus(
    db,
    actor,
    statusChangeSchema.parse({
      personId,
      status,
      pausedAt: status === "PAUSED" ? iso(today) : "",
      reason: "Retour",
    }),
  );
/** Modules, gear and post in order. */
async function complete(personId: string) {
  for (const code of ["CRB", "GQS", "TCAU", "TCAS"]) await record(personId, code);
  await saveGear(db, actor, { personId, step: "DONE", on: today });
  const mission = await makeMission(db, { date: plus(-3) });
  await db.missionAttendance.create({
    data: { missionId: mission.id, personId, state: "PRESENT", role: "TRAINEE" },
  });
}

describe("rules of the table", () => {
  it("wants the end and its reason together, not before the start, one open track", async () => {
    const { id: personId } = await volunteer();
    await expect(makeTrack(db, { personId, endedOn: today })).rejects.toThrow(
      /trainee_tracks_ended_complete/,
    );
    await expect(makeTrack(db, { personId, endReason: "LEFT" })).rejects.toThrow(
      /trainee_tracks_ended_complete/,
    );
    await expect(
      makeTrack(db, { personId, startedOn: today, endedOn: plus(-1), endReason: "LEFT" }),
    ).rejects.toThrow(/trainee_tracks_ended_after_start/);
    await makeTrack(db, { personId, endedOn: today, endReason: "LEFT" });
    await makeTrack(db, { personId });
    await expect(makeTrack(db, { personId })).rejects.toThrow(/Unique constraint/);
  });
});

describe("arrival", () => {
  it("opens when the NIVOL is added", async () => {
    const { personId, candidacyId } = await atGaia();
    await finalise(candidacyId);
    const [track, ...others] = await tracksOf(personId);
    expect(others).toEqual([]);
    expect(track).toMatchObject({
      startedOn: today,
      gearPlannedOn: null,
      gearDoneOn: null,
      endedOn: null,
      endReason: null,
      createdById: actor.userId,
    });
    expect(await openTraineeIds(db)).toEqual(new Set([personId]));
    expect(
      await db.auditLog.findMany({
        where: { entity: "TraineeTrack" },
        select: { action: true, entityId: true, actorId: true },
      }),
    ).toEqual([{ action: "CREATE", entityId: track?.id, actorId: actor.userId }]);
  });

  it("valid PSE opens nothing, a PSE2 neither", async () => {
    for (const code of ["PSE", "PSE2"]) {
      await db.referenceItem.upsert({
        where: { code },
        create: {
          id: ref(code),
          code,
          label: code,
          category: "FORMATION_IS",
          kind: "TRAINING",
        },
        update: {},
      });
      const { personId, candidacyId } = await atGaia();
      await record(personId, code);
      await finalise(candidacyId);
      expect(await tracksOf(personId)).toEqual([]);
    }
  });

  it("expired or declared PSE opens", async () => {
    for (const data of [{ expiresAt: plus(-1) }, { result: "TO_CONFIRM" }]) {
      const { personId, candidacyId } = await atGaia();
      await record(personId, "PSE", data);
      await finalise(candidacyId);
      expect(await tracksOf(personId)).toHaveLength(1);
    }
  });

  it("undone integration closes, finalising again reopens and keeps the gear", async () => {
    const { personId, candidacyId } = await atGaia();
    await finalise(candidacyId);
    await saveGear(db, actor, { personId, step: "DONE", on: plus(-1) });
    await undo(personId, candidacyId);
    const [closed] = await tracksOf(personId);
    expect(closed).toMatchObject({ endedOn: today, endReason: "INTEGRATION_UNDONE" });
    await finalise(candidacyId);
    expect(await tracksOf(personId)).toEqual([
      {
        ...closed,
        endedOn: null,
        endReason: null,
        gearDoneOn: plus(-1),
        updatedAt: expect.any(Date) as Date,
      },
    ]);
  });

  it("a failed finalisation leaves no track", async () => {
    const { personId, candidacyId } = await atGaia();
    await expect(
      finalise(candidacyId, testNivol(), {
        beforeCommit: () => Promise.reject(new Error("panne provoquée (test)")),
      }),
    ).rejects.toThrow("panne provoquée");
    // The same after the track itself was written.
    await expect(
      withAudit(db, { userId: actor.userId }, async (tx, audit) => {
        await tx.person.update({
          where: { id: personId },
          data: { status: "ACTIVE", nivol: testNivol() },
        });
        await settleTrack(tx, audit, actor, personId, today, "NIVOL_ADDED");
        throw new Error("panne tardive (test)");
      }),
    ).rejects.toThrow("panne tardive");
    expect(await tracksOf(personId)).toEqual([]);
    expect(await trackAudits()).toBe(0);
  });
});

describe("departure and return", () => {
  it("departure closes, return reopens", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, startedOn: plus(-90), gearDoneOn: plus(-40) });
    await leave(personId);
    expect(await tracksOf(personId)).toMatchObject([{ endedOn: today, endReason: "LEFT" }]);
    await comeBack(personId);
    expect(await tracksOf(personId)).toMatchObject([
      { startedOn: plus(-90), gearDoneOn: plus(-40), endedOn: null, endReason: null },
    ]);
  });

  it("a return straight into a pause reopens too", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId });
    await leave(personId);
    await comeBack(personId, "PAUSED");
    expect(await openTraineeIds(db)).toEqual(new Set([personId]));
  });

  it("return never creates a track, nor reopens one ended for another reason", async () => {
    const without = await volunteer();
    const notAiming = await volunteer();
    await makeTrack(db, { personId: notAiming.id, endedOn: today, endReason: "NOT_AIMING" });
    for (const { id } of [without, notAiming]) {
      await leave(id);
      await comeBack(id);
    }
    expect(await tracksOf(without.id)).toEqual([]);
    expect(await tracksOf(notAiming.id)).toMatchObject([{ endReason: "NOT_AIMING" }]);
  });

  it("return with a valid PSE reopens nothing", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId });
    await leave(personId);
    await record(personId, "PSE");
    await comeBack(personId);
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "LEFT" }]);
  });

  it("return as a candidate: nothing at first, then the NIVOL reopens her track", async () => {
    const { id: personId, nivol } = await volunteer();
    await makeTrack(db, { personId, gearDoneOn: plus(-40) });
    await leave(personId);
    const { candidacyId } = await reengagePerson(db, actor, {
      personId,
      source: null,
      interest: null,
      note: null,
    });
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "LEFT" }]);
    await db.candidacy.update({ where: { id: candidacyId }, data: { stage: "GAIA" } });
    await finalise(candidacyId, nivol ?? "");
    expect(await tracksOf(personId)).toMatchObject([{ gearDoneOn: plus(-40), endedOn: null }]);
  });

  it("pause, suspension and inactivity keep the track open", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId });
    for (const status of ["PAUSED", "SUSPENDED", "INACTIVE"]) {
      await comeBack(personId, status);
      expect(await openTraineeIds(db)).toEqual(new Set([personId]));
    }
  });

  it("a new end for a pause leaves the track as it was", async () => {
    const { id: personId } = await volunteer({ status: "PAUSED", pausedAt: today });
    await makeTrack(db, { personId, gearPlannedOn: plus(3) });
    const closed = await volunteer({ status: "PAUSED", pausedAt: today });
    await makeTrack(db, { personId: closed.id, endedOn: today, endReason: "LEFT" });
    for (const id of [personId, closed.id]) {
      const before = await db.traineeTrack.findMany({ where: { personId: id } });
      await changePersonStatus(
        db,
        actor,
        statusChangeSchema.parse({ personId: id, status: "PAUSED", pauseUntil: iso(plus(9)) }),
        today,
      );
      expect(await db.traineeTrack.findMany({ where: { personId: id } })).toEqual(before);
    }
  });
});

describe("PSE results", () => {
  it("a pass closes, its correction reopens", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, startedOn: plus(-90) });
    const pass = await record(personId, "PSE", { date: plus(-1) });
    await settle(personId, "PSE_RESULT");
    expect(await tracksOf(personId)).toMatchObject([{ endedOn: today, endReason: "PSE_OBTAINED" }]);
    await db.trainingRecord.update({ where: { id: pass.id }, data: { result: "FAILED" } });
    await settle(personId, "PSE_RESULT");
    expect(await tracksOf(personId)).toMatchObject([
      { startedOn: plus(-90), endedOn: null, endReason: null },
    ]);
  });

  it("an expiry does not reopen, nor a correction that leaves another pass", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: plus(-20), endReason: "PSE_OBTAINED" });
    await record(personId, "PSE", { expiresAt: plus(-1) });
    await settle(personId, "PSE_RESULT");
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "PSE_OBTAINED" }]);
  });

  it("a result never opens a first track, nor reopens « ne vise pas »", async () => {
    const { id: first } = await volunteer();
    const { id: second } = await volunteer();
    await makeTrack(db, { personId: second, endedOn: today, endReason: "NOT_AIMING" });
    for (const id of [first, second]) await settle(id, "PSE_RESULT");
    expect(await openTraineeIds(db)).toEqual(new Set());
  });

  it("a PSE corrected while she was away: the return, or a new NIVOL, takes the track up again", async () => {
    const { id: back } = await volunteer();
    const { id: arrived } = await volunteer();
    const { id: byHand } = await volunteer();
    for (const personId of [back, arrived, byHand])
      await makeTrack(db, {
        personId,
        gearDoneOn: plus(-20),
        endedOn: plus(-9),
        endReason: "PSE_OBTAINED",
      });
    await leave(back);
    await comeBack(back);
    await settle(arrived, "NIVOL_ADDED");
    await startTrack(db, actor, { personId: byHand });
    for (const personId of [back, arrived, byHand]) {
      const tracks = await tracksOf(personId);
      expect(tracks).toHaveLength(1);
      expect(tracks).toMatchObject([{ gearDoneOn: plus(-20), endedOn: null, endReason: null }]);
    }
  });

  it("an older PSE, expired before the track ended, does not keep it closed", async () => {
    const people = await Promise.all([volunteer(), volunteer(), volunteer(), volunteer()]);
    const [corrected, back, arrived, byHand] = people.map((p) => p.id) as [
      string,
      string,
      string,
      string,
    ];
    for (const { id: personId } of people) {
      await makeTrack(db, {
        personId,
        gearDoneOn: plus(-20),
        endedOn: plus(-9),
        endReason: "PSE_OBTAINED",
      });
      await record(personId, "PSE", { date: plus(-1500), expiresAt: plus(-10) });
    }
    await settle(corrected, "PSE_RESULT");
    await leave(back);
    await comeBack(back);
    await settle(arrived, "NIVOL_ADDED");
    await startTrack(db, actor, { personId: byHand });
    for (const { id } of people) {
      const tracks = await tracksOf(id);
      expect(tracks).toHaveLength(1);
      expect(tracks).toMatchObject([{ gearDoneOn: plus(-20), endedOn: null, endReason: null }]);
    }
  });

  it("a PSE that expires the very day the track ended still counts", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: plus(-9), endReason: "PSE_OBTAINED" });
    await record(personId, "PSE", { expiresAt: plus(-9) });
    await settle(personId, "PSE_RESULT");
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "PSE_OBTAINED" }]);
  });

  it("an undated PSE never expires: the track stays closed", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: plus(-9), endReason: "PSE_OBTAINED" });
    await record(personId, "PSE", { date: null, expiresAt: null });
    await settle(personId, "PSE_RESULT");
    await leave(personId);
    await comeBack(personId);
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "PSE_OBTAINED" }]);
  });

  it("a return after a PSE that expired reopens nothing", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: plus(-20), endReason: "PSE_OBTAINED" });
    await record(personId, "PSE", { expiresAt: plus(-1) });
    await leave(personId);
    await comeBack(personId);
    expect(await tracksOf(personId)).toMatchObject([{ endReason: "PSE_OBTAINED" }]);
  });

  it("a new NIVOL after a PSE that expired opens a second track", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: plus(-20), endReason: "PSE_OBTAINED" });
    await record(personId, "PSE", { expiresAt: plus(-1) });
    await settle(personId, "NIVOL_ADDED");
    expect(await tracksOf(personId)).toMatchObject([
      { endReason: "PSE_OBTAINED" },
      { endReason: null },
    ]);
  });
});

describe("settleTrack", () => {
  it("second call writes no audit line", async () => {
    const { id: personId } = await volunteer();
    await settle(personId, "NIVOL_ADDED");
    const row = await tracksOf(personId);
    await settle(personId, "NIVOL_ADDED");
    expect(await tracksOf(personId)).toEqual(row);
    expect(await trackAudits()).toBe(1);
    await db.person.update({
      where: { id: personId },
      data: { status: "LEFT", leftAt: today },
    });
    await settle(personId, "LEFT");
    const audits = await trackAudits();
    await settle(personId, "LEFT");
    expect(await trackAudits()).toBe(audits);
  });

  it("never two open tracks, two calls at once", async () => {
    const { id: personId } = await volunteer();
    await Promise.all([
      settle(personId, "NIVOL_ADDED"),
      startTrack(db, actor, { personId }),
      settle(personId, "NIVOL_ADDED"),
    ]);
    expect(await tracksOf(personId)).toHaveLength(1);
    expect(await trackAudits()).toBe(1);
  });

  it("reads the open track first, even when an ended one was created later", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, createdAt: plus(-10) });
    await makeTrack(db, { personId, endedOn: plus(-2), endReason: "LEFT", createdAt: plus(-5) });
    await settle(personId, "NIVOL_ADDED");
    await saveGear(db, actor, { personId, step: "DONE", on: today });
    expect(await tracksOf(personId)).toMatchObject([
      { endedOn: null, gearDoneOn: today },
      { endReason: "LEFT", gearDoneOn: null },
    ]);
  });

  it("a return waits for the departure being written", async () => {
    const { id: personId } = await volunteer();
    await makeTrack(db, { personId, endedOn: today, endReason: "LEFT" });
    let running: Promise<unknown> = Promise.resolve();
    await db.$transaction(async (tx) => {
      await tx.person.update({
        where: { id: personId },
        data: { status: "LEFT", leftAt: today, leftReason: "MOVED" },
      });
      running = comeBack(personId);
      running.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await running;
    expect(await tracksOf(personId)).toMatchObject([{ endedOn: null }]);
  });

  it("closes a track left open by the previous version, and opens none for an archived person", async () => {
    const left = await volunteer({ status: "LEFT", leftAt: today });
    await makeTrack(db, { personId: left.id });
    await settle(left.id, "IMPORTED");
    expect(await tracksOf(left.id)).toMatchObject([{ endReason: "LEFT" }]);
    const archived = await volunteer({ archivedAt: new Date() });
    await settle(archived.id, "NIVOL_ADDED");
    expect(await tracksOf(archived.id)).toEqual([]);
  });

  it("never ends before the start", async () => {
    const { id: personId } = await volunteer({ status: "LEFT", leftAt: today });
    await makeTrack(db, { personId, startedOn: today });
    await settle(personId, "LEFT", plus(-5));
    expect(await tracksOf(personId)).toMatchObject([{ endedOn: today }]);
  });
});

describe("in a track", () => {
  it("leaves out candidates, departures, archived people and holders of a valid PSE", async () => {
    const make = async (data: Parameters<typeof makePerson>[1] = {}) => {
      const { id: personId } = await volunteer(data);
      await makeTrack(db, { personId });
      return personId;
    };
    const kept = [await make(), await make({ status: "INACTIVE" })];
    await make({ status: "CANDIDATE", nivol: null });
    await make({ status: "LEFT", leftAt: today });
    await make({ archivedAt: new Date() });
    await record(await make(), "PSE");
    const expired = await make();
    await record(expired, "PSE", { expiresAt: plus(-1) });
    expect(await openTraineeIds(db)).toEqual(new Set([...kept, expired]));
    expect(await openTraineeIds(db, [kept[0] ?? ""])).toEqual(new Set([kept[0]]));
    expect(await openTraineeIds(db, [])).toEqual(new Set());
  });
});

describe("by hand", () => {
  it("starts for somebody active or paused, once, and takes the former track up again", async () => {
    const { id: personId } = await volunteer({ status: "PAUSED", pausedAt: today });
    await startTrack(db, actor, { personId });
    await startTrack(db, actor, { personId });
    expect(await trackAudits()).toBe(1);
    await saveGear(db, actor, { personId, step: "DONE", on: today });
    await stopTrack(db, actor, { personId });
    await startTrack(db, actor, { personId });
    expect(await tracksOf(personId)).toMatchObject([{ gearDoneOn: today, endedOn: null }]);
  });

  it("refuses the others", async () => {
    const holder = await volunteer();
    await record(holder.id, "PSE");
    await expect(startTrack(db, actor, { personId: holder.id })).rejects.toThrow(
      "Cette personne a déjà un PSE valide.",
    );
    const others = [
      await makePerson(db),
      await volunteer({ status: "SUSPENDED" }),
      await volunteer({ archivedAt: new Date() }),
    ];
    for (const { id: personId } of others)
      await expect(startTrack(db, actor, { personId })).rejects.toThrow(
        "Seule une personne active ou en pause peut être suivie jusqu'au PSE.",
      );
    await expect(startTrack(db, actor, { personId: "inconnu" })).rejects.toThrow(
      "Personne introuvable.",
    );
    expect(await db.traineeTrack.count()).toBe(0);
  });

  it("not aiming keeps the PSE registration", async () => {
    const { id: personId } = await volunteer();
    await startTrack(db, actor, { personId });
    const line = await record(personId, "PSE", { result: "REGISTERED", date: plus(20) });
    const wish = await db.trainingWish.create({ data: { personId, referenceId: ref("PSE") } });
    await stopTrack(db, actor, { personId });
    expect(await tracksOf(personId)).toMatchObject([{ endedOn: today, endReason: "NOT_AIMING" }]);
    expect(await db.trainingRecord.findUnique({ where: { id: line.id } })).toEqual(line);
    expect(await db.trainingWish.findUnique({ where: { id: wish.id } })).toEqual(wish);
    await expect(stopTrack(db, actor, { personId })).rejects.toThrow(/n'est plus ouvert/);
  });

  it("plans, validates and clears the gear", async () => {
    const { id: personId } = await volunteer();
    await startTrack(db, actor, { personId });
    const gear = async () => {
      const [track] = await tracksOf(personId);
      return [track?.gearPlannedOn, track?.gearDoneOn];
    };
    await saveGear(db, actor, { personId, step: "PLANNED", on: plus(5) });
    expect(await gear()).toEqual([plus(5), null]);
    await saveGear(db, actor, { personId, step: "DONE", on: today });
    expect(await gear()).toEqual([plus(5), today]);
    await saveGear(db, actor, { personId, step: "PLANNED", on: plus(7) });
    expect(await gear()).toEqual([plus(7), null]);
    await saveGear(db, actor, { personId, step: "CLEARED" });
    expect(await gear()).toEqual([null, null]);
    await expect(saveGear(db, actor, { personId, step: "DONE", on: plus(1) })).rejects.toThrow(
      "Cette date est dans le futur.",
    );
    await expect(saveGear(db, actor, { personId, step: "PLANNED", on: plus(-1) })).rejects.toThrow(
      "Choisis une date à partir d'aujourd'hui.",
    );
    await stopTrack(db, actor, { personId });
    await expect(saveGear(db, actor, { personId, step: "DONE", on: today })).rejects.toThrow(
      /n'est plus ouvert/,
    );
  });
});

describe("a window opened before somebody else's save", () => {
  const start = async () => {
    const { id: personId } = await volunteer();
    await startTrack(db, actor, { personId });
    return personId;
  };
  const MISSING = { state: "MISSING", on: null } as const;
  const STALE = "Le matériel a changé entre-temps. Recharge la page.";

  it("does not erase the gear done since", async () => {
    const personId = await start();
    const done = { personId, step: "DONE", on: plus(-1) } as const;
    await setGear(db, actor, { ...done, seen: MISSING });
    const before = [await tracksOf(personId), await trackAudits()];
    for (const input of [
      { personId, step: "PLANNED", on: plus(5) } as const,
      { personId, step: "DONE", on: today } as const,
    ])
      await expect(setGear(db, actor, { ...input, seen: MISSING })).rejects.toThrow(STALE);
    // « Effacer la date » of a window that showed a planned day.
    await expect(
      setGear(db, actor, {
        personId,
        step: "CLEARED",
        seen: { state: "PLANNED", on: plus(5) },
      }),
    ).rejects.toThrow(STALE);
    expect([await tracksOf(personId), await trackAudits()]).toEqual(before);
  });

  it("refuses too when only the day changed", async () => {
    const personId = await start();
    await setGear(db, actor, { personId, step: "PLANNED", on: plus(5), seen: MISSING });
    await expect(
      setGear(db, actor, {
        personId,
        step: "DONE",
        on: today,
        seen: { state: "PLANNED", on: plus(4) },
      }),
    ).rejects.toThrow(STALE);
  });

  it("accepts the same save sent twice, and writes it once", async () => {
    const personId = await start();
    const planned = { personId, step: "PLANNED", on: plus(5), seen: MISSING } as const;
    const done = {
      personId,
      step: "DONE",
      on: today,
      seen: { state: "PLANNED", on: plus(5) },
    } as const;
    const cleared = { personId, step: "CLEARED", seen: { state: "DONE", on: today } } as const;
    for (const input of [planned, done, cleared]) {
      await setGear(db, actor, input);
      const saved = [await tracksOf(personId), await trackAudits()];
      await setGear(db, actor, input);
      expect([await tracksOf(personId), await trackAudits()]).toEqual(saved);
    }
  });
});

describe("pseGate", () => {
  it("stops the trainees not ready and the candidates, lets the others through", async () => {
    const candidate = await makePerson(db, { firstName: "Noé", lastName: "Fictif" });
    const waiting = await volunteer({ firstName: "Louise", lastName: "Fictive" });
    await startTrack(db, actor, { personId: waiting.id });
    for (const code of ["CRB", "GQS", "TCAU"]) await record(waiting.id, code);
    const ready = await volunteer();
    await startTrack(db, actor, { personId: ready.id });
    await complete(ready.id);
    const other = await volunteer();
    const holder = await volunteer();
    await record(holder.id, "PSE");
    await makeTrack(db, { personId: holder.id });

    const ids = [other, waiting, ready, holder, candidate].map((p) => p.id);
    expect(await db.$transaction((tx) => pseGate(tx, ids, today))).toEqual([
      {
        personId: waiting.id,
        name: "Louise Fictive",
        missing: [
          {
            kind: "MODULE",
            referenceId: ref("TCAS"),
            code: "TCAS",
            label: "Module du tronc commun",
          },
          { kind: "GEAR" },
          { kind: "POST" },
        ],
      },
      { personId: candidate.id, name: "Noé Fictif", missing: [{ kind: "NIVOL" }] },
    ]);
    expect(await db.$transaction((tx) => pseGate(tx, [], today))).toEqual([]);
  });

  it("stops a person who comes back until her arrival is finished", async () => {
    const kinds = async (personId: string) =>
      (await pseGate(db, [personId], today)).flatMap((b) => b.missing.map((m) => m.kind));
    const again = (personId: string) =>
      reengagePerson(db, actor, { personId, source: null, interest: null, note: null });
    const gone = { leftAt: plus(-9), leftReason: "MOVED" as const };
    const known = await volunteer({ status: "LEFT", ...gone });
    const unknown = await makePerson(db, { status: "LEFT", ...gone });
    const holder = await volunteer({ status: "LEFT", ...gone });
    await record(holder.id, "PSE");
    const holderNoNivol = await makePerson(db, { status: "LEFT", ...gone });
    await record(holderNoNivol.id, "PSE");
    const inTrack = await volunteer({ status: "INACTIVE" });
    await makeTrack(db, { personId: inTrack.id });
    for (const p of [known, unknown, holder, holderNoNivol, inTrack]) await again(p.id);
    expect(await kinds(known.id)).toEqual(["ARRIVAL"]);
    expect(await kinds(unknown.id)).toEqual(["NIVOL"]);
    expect(await kinds(holder.id)).toEqual([]);
    expect(await kinds(holderNoNivol.id)).toEqual(["NIVOL"]);
    expect(await kinds(inTrack.id)).toEqual(["ARRIVAL"]);
    // A closed candidacy stops nobody.
    await db.candidacy.updateMany({
      where: { personId: known.id },
      data: { stage: "ABANDONED", abandonReason: "NO_RESPONSE", closedAt: new Date() },
    });
    expect(await kinds(known.id)).toEqual([]);
  });
});

describe("traineeBoard", () => {
  it("a module to confirm is in the card of the modules to plan", async () => {
    const { id: personId } = await volunteer();
    await startTrack(db, actor, { personId });
    await complete(personId);
    await db.trainingRecord.updateMany({
      where: { personId, referenceId: ref("TCAS") },
      data: { result: "TO_CONFIRM" },
    });
    const board = await traineeBoard(db, actor, { filter: "MODULES" }, today);
    expect(board.counts).toMatchObject({ MODULES: 1, PSE: 0 });
    expect(board.rows.map((r) => r.personId)).toEqual([personId]);
  });

  it("cards and rows give the same totals, suspended and inactive people apart", async () => {
    const start = await volunteer({ lastName: "Alpha" });
    const gear = await volunteer({ lastName: "Bravo" });
    const ready = await volunteer({ lastName: "Charlie", status: "PAUSED", pausedAt: today });
    const away = await volunteer({ lastName: "Delta" });
    for (const p of [start, gear, ready, away]) await startTrack(db, actor, { personId: p.id });
    await db.person.update({ where: { id: away.id }, data: { status: "SUSPENDED" } });
    await saveGear(db, actor, { personId: gear.id, step: "DONE", on: today });
    await complete(ready.id);
    await makeComment(db, { personId: gear.id, authorId: actor.userId });
    await makeComment(db, {
      personId: gear.id,
      authorId: actor.userId,
      archivedAt: new Date(),
      archivedById: actor.userId,
    });
    await volunteer({ lastName: "Hors parcours" });

    const board = await traineeBoard(db, actor, {}, today);
    expect(board.rows.map((r) => r.personId)).toEqual([start.id, gear.id, ready.id]);
    expect(board.rows.map((r) => r.comments)).toEqual([0, 1, 0]);
    expect(board).toMatchObject({
      total: 3,
      withdrawn: 1,
      counts: { MODULES: 2, GEAR: 1, POST: 1, PSE: 1 },
    });
    for (const filter of ["MODULES", "GEAR", "POST", "PSE"] as const) {
      const filtered = await traineeBoard(db, actor, { filter }, today);
      expect(filtered.rows).toHaveLength(board.counts[filter]);
      expect(filtered.counts).toEqual(board.counts);
    }
    const others = await traineeBoard(db, actor, { withdrawn: true }, today);
    expect(others.rows.map((r) => r.personId)).toEqual([away.id]);
    expect(others).toMatchObject({ total: 1, withdrawn: 1 });
  });
});

describe("somebody in a track who comes back", () => {
  it("the list and her page say like the gate that her arrival comes first", async () => {
    const { id: personId } = await volunteer();
    await startTrack(db, actor, { personId });
    await complete(personId);
    await db.person.update({ where: { id: personId }, data: { status: "INACTIVE" } });
    await reengagePerson(db, actor, { personId, source: null, interest: null, note: null });
    const [block] = await pseGate(db, [personId], today);
    expect(block?.missing).toEqual([{ kind: "ARRIVAL" }]);
    const facts = await loadPersonFacts(db, personId);
    if (!facts) throw new Error("no facts");
    const page = await traineePage(db, actor, personId, facts, today);
    const board = await traineeBoard(db, actor, { withdrawn: true }, today);
    for (const steps of [page?.steps, board.rows[0]?.steps])
      expect(steps).toMatchObject({ missing: block?.missing, ready: false, next: "ARRIVAL" });
    expect(board.counts.PSE).toBe(0);

    await db.candidacy.updateMany({
      where: { personId },
      data: { stage: "ABANDONED", abandonReason: "NO_RESPONSE", closedAt: new Date() },
    });
    expect(await traineePage(db, actor, personId, facts, today)).toMatchObject({
      steps: { missing: [], ready: true, next: "PSE" },
    });
  });
});

describe("traineePage", () => {
  const page = async (personId: string) => {
    const facts = await loadPersonFacts(db, personId);
    if (!facts) throw new Error("no facts");
    return traineePage(db, actor, personId, facts, today);
  };

  it("gives the steps and an open request for the PSE, nothing without a track", async () => {
    const { id: personId } = await volunteer();
    expect(await page(personId)).toBeNull();
    await startTrack(db, actor, { personId });
    expect(await page(personId)).toMatchObject({
      startedOn: today,
      pseWish: false,
      steps: { ready: false, next: "MODULE" },
    });
    await db.trainingWish.create({ data: { personId, referenceId: ref("PSE") } });
    await complete(personId);
    expect(await page(personId)).toMatchObject({
      gearDoneOn: today,
      pseWish: true,
      steps: { ready: true, next: "PSE" },
    });
  });
});
