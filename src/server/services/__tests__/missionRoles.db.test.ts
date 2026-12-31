import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import {
  createMission,
  missionDetail,
  registerPeople,
  removeFromMission,
  saveAttendance,
  updateMission,
} from "@/server/services/missions";
import type { AttendanceChange, MissionInput } from "@/server/services/missions";
import { personActivity } from "@/server/services/missionActivity";
import type { Actor } from "@/server/policy/types";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

/** The role somebody had at a mission, among what she can do that day (ADR-100). */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const NOT_HELD = "Anne Démo : ce rôle n'est plus possible à cette date. Recharge la page.";

let actor: Actor;
let person: { id: string };
let refs: Map<string, string>;
const ref = (code: string) => refs.get(code) ?? "";

beforeEach(async () => {
  await resetDatabase(db);
  const user = await makeUser(db, { name: "Alex Démo" });
  actor = { userId: user.id, name: "Alex Démo", email: user.email, profiles: new Set() };
  person = await makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    firstName: "Anne",
    lastName: "Naissance",
    usageName: "Démo",
  });
  const items: [string, string, "TRAINING" | "FUNCTION"][] = [
    ["PSE", "Premiers secours en équipe", "TRAINING"],
    ["ECG", "Formation ECG", "TRAINING"],
    ["FCPSE", "Formation continue PSE", "TRAINING"],
    ["OPR", "Opérateur radio", "TRAINING"],
    ["CI", "Chef d'intervention (fonction)", "FUNCTION"],
    ["CHEF_PAPS", "Chef de PAPS", "FUNCTION"],
  ];
  refs = new Map();
  for (const [i, [code, label, kind]] of items.entries()) {
    const item = await db.referenceItem.upsert({
      where: { code },
      update: { active: true },
      create: {
        code,
        label,
        kind,
        category: kind === "TRAINING" ? "FORMATION_IS" : "SECOURS",
        sortOrder: 900 + i,
      },
    });
    refs.set(code, item.id);
  }
});

const pass = (code: string, data: Partial<Prisma.TrainingRecordUncheckedCreateInput> = {}) =>
  db.trainingRecord.create({
    data: {
      personId: person.id,
      referenceId: ref(code),
      result: "PASSED",
      date: day("2025-01-10"),
      ...data,
    },
  });
const appoint = (code: string, startDate: Date, endDate: Date | null = null) =>
  db.appointment.create({
    data: { personId: person.id, referenceId: ref(code), startDate, endDate },
  });

const fields = (date: Date): MissionInput => ({
  type: "POSTE",
  name: "Poste du parc (fictif)",
  date,
  startTime: "08:00",
  endTime: "16:00",
  organizer: "UL_VERSAILLES",
  organizerOther: null,
  place: null,
});
const missionOn = (date = TODAY) =>
  createMission(db, actor, { ...fields(date), personIds: [person.id] }, TODAY);
async function lineOf(missionId: string) {
  const line = (await missionDetail(db, actor, missionId, TODAY))?.lines[0];
  if (!line) throw new Error("no line");
  return line;
}
const save = async (missionId: string, over: Partial<AttendanceChange>) => {
  const line = await lineOf(missionId);
  return saveAttendance(
    db,
    actor,
    {
      missionId,
      lines: [
        {
          attendanceId: line.id,
          from: line.state,
          fromRole: line.role,
          fromRoleReferenceId: line.precise?.id ?? null,
          fromStartTime: line.startTime,
          fromEndTime: line.endTime,
          fromMinutes: line.minutes,
          state: "PRESENT",
          role: line.role,
          roleReferenceId: line.precise?.id ?? null,
          startTime: line.startTime,
          endTime: line.endTime,
          ...over,
        },
      ],
    },
    TODAY,
  );
};
const offered = async (missionId: string) => (await lineOf(missionId)).roles.map((r) => r.label);

describe("the roles offered", () => {
  it("what she can do on the day of the mission, as « Peut faire » reads", async () => {
    await pass("PSE");
    await pass("ECG");
    await pass("FCPSE");
    await pass("OPR", { cancelledAt: new Date(), cancelReason: "Erreur" });
    await appoint("CHEF_PAPS", day("2026-01-01"));
    await appoint("CI", day("2026-01-01"), day("2026-06-30"));
    expect(await offered(await missionOn())).toEqual(["PSE", "PSE en réseau", "Chef de PAPS"]);
    expect(await offered(await missionOn(day("2026-06-30")))).toEqual([
      "PSE",
      "PSE en réseau",
      "CI",
      "Chef de PAPS",
    ]);
    expect(await offered(await missionOn(day("2025-01-09")))).toEqual([]);
  });

  it("not a training over by then, nor a code no longer used", async () => {
    await pass("PSE", { expiresAt: day("2026-11-05") });
    await pass("OPR");
    await db.referenceItem.update({ where: { code: "OPR" }, data: { active: false } });
    expect(await offered(await missionOn())).toEqual([]);
    await db.referenceItem.update({ where: { code: "OPR" }, data: { active: true } });
  });
});

describe("the role put by default (ADR-102)", () => {
  const PSE = { role: "VOLUNTEER", precise: { label: "PSE" } };

  it("is PSE for who has one that day, whatever else she can do; changed by hand", async () => {
    await pass("PSE");
    await pass("ECG");
    await appoint("CI", day("2026-01-01"));
    const missionId = await missionOn();
    expect(await lineOf(missionId)).toMatchObject(PSE);
    await save(missionId, { roleReferenceId: ref("CI") });
    // Put on the list again by mistake: her role stays.
    await registerPeople(db, actor, { missionId, personIds: [person.id] }, TODAY);
    expect(await lineOf(missionId)).toMatchObject({ precise: { label: "CI" } });
    await save(missionId, { roleReferenceId: null });
    expect(await lineOf(missionId)).toMatchObject({ role: "VOLUNTEER", precise: null });
  });

  it("is PSE too for people added later, and again after a removal", async () => {
    await pass("PSE");
    const missionId = await createMission(db, actor, { ...fields(TODAY), personIds: [] }, TODAY);
    const add = () => registerPeople(db, actor, { missionId, personIds: [person.id] }, TODAY);
    await add();
    expect(await lineOf(missionId)).toMatchObject(PSE);
    const { id } = await lineOf(missionId);
    await removeFromMission(db, actor, { missionId, attendanceId: id });
    await add();
    expect(await lineOf(missionId)).toMatchObject(PSE);
  });

  it("stays « Bénévole » without a PSE on that day", async () => {
    await appoint("CI", day("2026-01-01"));
    expect(await lineOf(await missionOn())).toMatchObject({ role: "VOLUNTEER", precise: null });
    await pass("PSE", { date: day("2026-11-07") });
    expect(await lineOf(await missionOn())).toMatchObject({ role: "VOLUNTEER", precise: null });
  });

  it("stays « Stagiaire » on a « poste » for a trainee", async () => {
    await db.traineeTrack.create({ data: { personId: person.id, startedOn: TODAY } });
    expect(await lineOf(await missionOn())).toMatchObject({ role: "TRAINEE", precise: null });
  });
});

describe("the role noted", () => {
  it("is kept beside « Bénévole », which the figures read, and traced", async () => {
    const missionId = await missionOn();
    await pass("PSE");
    expect(await save(missionId, { roleReferenceId: ref("PSE") })).toBe(1);
    expect(await lineOf(missionId)).toMatchObject({
      role: "VOLUNTEER",
      precise: { id: ref("PSE"), label: "PSE" },
    });
    expect((await personActivity(db, actor, person.id, {}, TODAY))?.missions[0]).toMatchObject({
      role: "VOLUNTEER",
      preciseRole: "PSE",
    });
    const { id } = await lineOf(missionId);
    expect(
      await db.auditLog.count({ where: { entityId: id, field: "roleReferenceId" } }),
    ).toBeGreaterThan(0);
  });

  it("is refused when she cannot do it that day, and nothing is saved", async () => {
    await pass("PSE", { date: day("2026-11-07") });
    const missionId = await missionOn();
    for (const code of ["PSE", "FCPSE", "CI"])
      await expect(save(missionId, { roleReferenceId: ref(code) })).rejects.toThrow(NOT_HELD);
    await expect(save(missionId, { roleReferenceId: "inconnu" })).rejects.toThrow(NOT_HELD);
    expect(await lineOf(missionId)).toMatchObject({ state: "REGISTERED", precise: null });
  });

  it("stays when she loses the function, or the mission moves; the hours still change", async () => {
    const job = await appoint("CI", day("2026-01-01"));
    const missionId = await missionOn();
    await save(missionId, { roleReferenceId: ref("CI") });
    await db.appointment.update({ where: { id: job.id }, data: { endDate: day("2026-02-01") } });
    await db.referenceItem.update({ where: { code: "CI" }, data: { active: false } });
    const moved = { ...fields(day("2026-11-05")), missionId, seen: fields(TODAY) };
    await updateMission(db, actor, moved, TODAY);
    expect(await save(missionId, { startTime: "08:00", endTime: "10:00" })).toBe(1);
    const line = await lineOf(missionId);
    expect(line.precise?.label).toBe("CI");
    expect(line.roles.map((r) => r.label)).toEqual(["CI"]);
    await db.referenceItem.update({ where: { code: "CI" }, data: { active: true } });
  });

  it("a trainee has none", async () => {
    await pass("PSE");
    const missionId = await missionOn();
    await save(missionId, { roleReferenceId: ref("PSE") });
    await save(missionId, { role: "TRAINEE" });
    expect(await lineOf(missionId)).toMatchObject({ role: "TRAINEE", precise: null });
  });

  it("changed meanwhile, the save is refused", async () => {
    await pass("PSE");
    const missionId = await missionOn();
    await expect(
      save(missionId, { fromRoleReferenceId: null, roleReferenceId: null }),
    ).rejects.toThrow("La liste a changé.");
  });
});

describe("the database", () => {
  it("refuses a precise role to a trainee; the previous version makes one all the same", async () => {
    await pass("PSE");
    const missionId = await missionOn();
    await save(missionId, { roleReferenceId: ref("PSE") });
    const { id } = await lineOf(missionId);
    await expect(
      db.$executeRaw`UPDATE mission_attendances SET role = 'TRAINEE', role_reference_id = ${ref("CI")} WHERE id = ${id}`,
    ).rejects.toThrow(/mission_attendances_precise_role/);
    // It knows nothing of the precise role, which goes with the old one.
    await db.$executeRaw`UPDATE mission_attendances SET role = 'TRAINEE' WHERE id = ${id}`;
    expect(await lineOf(missionId)).toMatchObject({ role: "TRAINEE", precise: null });
  });
});
