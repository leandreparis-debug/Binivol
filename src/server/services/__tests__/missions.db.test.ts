import { beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { missionSchema, missionStatus } from "@/lib/missions";
import { createDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import {
  cancelMission,
  createMission,
  listMissions,
  missionCandidates,
  missionDetail,
  placeTrainee,
  registerPeople,
  removeFromMission,
  saveAttendance,
  updateMission as changeMission,
  type AttendanceChange,
  type MissionFields,
  type MissionInput,
} from "@/server/services/missions";
import { makeMission, makePerson, makeTrack, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

/** Missions and attendance: rules, locking and audit, on fictional data. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const YESTERDAY = day("2026-11-05");
const TOMORROW = day("2026-11-07");

const REFUSED_PERSON = "Cette personne ne peut pas être ajoutée à cette mission.";
const STALE = "La liste a changé. Recharge la page.";
const CANCELLED = "Cette mission est annulée.";
const TOO_EARLY = "Tu pourras confirmer les présences le jour de la mission.";
const CONFIRMED = "Des présences sont déjà confirmées. Choisis une date passée ou aujourd'hui.";
const NOT_PRESENT = "Une personne de la liste ne peut pas être notée présente à cette date.";
const NOT_FOUND = "Mission introuvable.";

/** Two accounts without any function: every active account has the same rights. */
let actor: Actor;
let other: Actor;

beforeAll(async () => {
  const account = async (name: string): Promise<Actor> => {
    const user = await makeUser(db, { name });
    return { userId: user.id, name, email: user.email, profiles: new Set() };
  };
  actor = await account("Alex Démo");
  other = await account("Camille Démo");
});

const volunteer = (data: Partial<Prisma.PersonUncheckedCreateInput> = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...data });
const volunteers = (n: number) => Promise.all(Array.from({ length: n }, () => volunteer()));
const gone = (leftAt: Date) => volunteer({ status: "LEFT", leftAt, leftReason: "MOVED" });

const fields = (over: Partial<MissionInput> = {}): MissionInput => ({
  type: "POSTE",
  name: "Poste du parc (fictif)",
  date: TODAY,
  startTime: "08:00",
  endTime: "16:00",
  organizer: "UL_VERSAILLES",
  organizerOther: null,
  place: "Parc (fictif)",
  ...over,
});

const create = (personIds: string[], over: Partial<MissionInput> = {}) =>
  createMission(db, actor, { ...fields(over), personIds }, TODAY);
const linesOf = (missionId: string) =>
  db.missionAttendance.findMany({ where: { missionId }, orderBy: { id: "asc" } });
const auditOf = (entityId: string) =>
  db.auditLog.findMany({ where: { entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });
const auditCount = () => db.auditLog.count();
/** A change made on a page just opened: it has seen the mission as it is. */
async function updateMission(
  on: typeof db,
  by: Actor,
  input: MissionFields & { missionId: string },
  today: Date,
) {
  const seen = await db.mission.findUnique({ where: { id: input.missionId } });
  return changeMission(on, by, { ...input, seen: seen ?? input }, today);
}

/** A mission with one registered person, and her line. */
async function withOne(over: Partial<MissionInput> = {}) {
  const person = await volunteer();
  const missionId = await createMission(
    db,
    actor,
    { ...fields(over), personIds: [person.id] },
    TODAY,
  );
  const [line] = await linesOf(missionId);
  if (!line) throw new Error("no line");
  return { missionId, person, line };
}

const change = (attendanceId: string, over: Partial<AttendanceChange> = {}): AttendanceChange => ({
  attendanceId,
  from: "REGISTERED",
  fromRole: "VOLUNTEER",
  fromRoleReferenceId: null,
  fromStartTime: null,
  fromEndTime: null,
  fromMinutes: null,
  state: "PRESENT",
  role: "VOLUNTEER",
  roleReferenceId: null,
  startTime: null,
  endTime: null,
  ...over,
});
/** Own hours from the start of the mission: 90 minutes, 2 hours. */
const until = (endTime: string) => ({ startTime: "08:00", endTime });

describe("createMission", () => {
  it.each([
    ["yesterday", YESTERDAY, "PRESENT"],
    ["today", TODAY, "REGISTERED"],
    ["tomorrow", TOMORROW, "REGISTERED"],
  ])("%s: the people are %3$s", async (_label, date, state) => {
    const people = await volunteers(2);
    const id = await create([...people.map((p) => p.id), people[0]?.id ?? ""], { date });
    const lines = await linesOf(id);
    expect(lines.map((l) => l.personId).sort()).toEqual(people.map((p) => p.id).sort());
    for (const l of lines) {
      expect(l).toMatchObject({
        state,
        role: "VOLUNTEER",
        minutes: null,
        createdById: actor.userId,
        updatedById: actor.userId,
      });
    }
  });

  it("accepts nobody, and writes the cleaned text", async () => {
    const parsed = missionSchema.parse({
      type: "AUTRE",
      name: "Poste\tdu parc",
      date: "2026-11-07",
      startTime: "22:30",
      endTime: "00:00",
      organizer: "AUTRE",
      organizerOther: " UL\tfictive ",
    });
    const id = await createMission(db, actor, { ...parsed, personIds: [] }, TODAY);
    expect(await db.mission.findUniqueOrThrow({ where: { id } })).toMatchObject({
      name: "Poste du parc",
      startTime: "22:30",
      endTime: "00:00",
      durationMinutes: 90,
      organizer: "AUTRE",
      organizerOther: "UL fictive",
      place: null,
      createdById: actor.userId,
    });
  });

  it("audits the mission and each line, the person only under her line", async () => {
    const { missionId, person, line } = await withOne();
    const mission = await auditOf(missionId);
    expect(mission).toHaveLength(1);
    expect(mission[0]).toMatchObject({
      action: "CREATE",
      entity: "Mission",
      actorId: actor.userId,
      actorLabel: actor.name,
    });
    expect(JSON.stringify(mission)).not.toContain(person.id);
    expect(await auditOf(line.id)).toMatchObject([
      { action: "CREATE", entity: "MissionAttendance", actorId: actor.userId },
    ]);
  });
});

describe("who can be added, when creating, adding or adding again", () => {
  const refused: [string, () => Promise<string>][] = [
    ["a candidate", async () => (await makePerson(db)).id],
    ["an archived person", async () => (await volunteer({ archivedAt: new Date() })).id],
    ["a person who left before", async () => (await gone(YESTERDAY)).id],
    ["an unknown person", () => Promise.resolve("nobody")],
  ];

  it.each(refused)("%s cancels the whole entry", async (_label, make) => {
    const [ok, bad] = [await volunteer(), await make()];
    const { missionId } = await withOne();
    const before = [
      await db.mission.count(),
      await db.missionAttendance.count(),
      await auditCount(),
    ];
    await expect(create([ok.id, bad])).rejects.toThrow(REFUSED_PERSON);
    await expect(
      registerPeople(db, actor, { missionId, personIds: [ok.id, bad] }, TODAY),
    ).rejects.toThrow(REFUSED_PERSON);
    expect([
      await db.mission.count(),
      await db.missionAttendance.count(),
      await auditCount(),
    ]).toEqual(before);
  });

  it("a removed line is not revived for a candidate or an archived person", async () => {
    for (const data of [
      { status: "CANDIDATE", nivol: null },
      { archivedAt: new Date() },
    ] as const) {
      const { missionId, person, line } = await withOne();
      await removeFromMission(db, actor, { missionId, attendanceId: line.id });
      await db.person.update({ where: { id: person.id }, data });
      await expect(
        registerPeople(db, actor, { missionId, personIds: [person.id] }, TODAY),
      ).rejects.toThrow(REFUSED_PERSON);
      expect((await linesOf(missionId))[0]?.removedAt).not.toBeNull();
    }
  });

  it("a person who left can be added until the day she left", async () => {
    const person = await gone(YESTERDAY);
    const id = await create([person.id], { date: YESTERDAY });
    expect(await linesOf(id)).toHaveLength(1);
  });
});

describe("registerPeople", () => {
  it("adds, ignores those already there, and counts only the new ones", async () => {
    const { missionId, person, line } = await withOne({ date: YESTERDAY });
    const [a, b] = await volunteers(2);
    if (!a || !b) throw new Error("people");
    const personIds = [person.id, a.id, b.id, a.id];
    expect(await registerPeople(db, other, { missionId, personIds }, TODAY)).toBe(2);
    const lines = await linesOf(missionId);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.state === "PRESENT")).toBe(true);
    const added = lines.find((l) => l.personId === a.id);
    expect(await auditOf(added?.id ?? "")).toMatchObject([
      { action: "CREATE", entity: "MissionAttendance", actorId: other.userId },
    ]);
    expect(await auditOf(line.id)).toHaveLength(1);
    expect(await registerPeople(db, other, { missionId, personIds }, TODAY)).toBe(0);
  });

  it("adding again after a removal reuses the line, with the default values", async () => {
    const { missionId, person, line } = await withOne();
    await saveAttendance(
      db,
      actor,
      { missionId, lines: [change(line.id, { role: "TRAINEE", ...until("09:00") })] },
      TODAY,
    );
    await removeFromMission(db, actor, { missionId, attendanceId: line.id });
    expect(await registerPeople(db, other, { missionId, personIds: [person.id] }, TODAY)).toBe(1);
    expect(await linesOf(missionId)).toMatchObject([
      {
        id: line.id,
        state: "REGISTERED",
        role: "VOLUNTEER",
        minutes: null,
        removedAt: null,
        removedById: null,
        updatedById: other.userId,
      },
    ]);
    const revived = (await auditOf(line.id)).filter((e) => e.actorId === other.userId);
    expect(revived.map((e) => e.field).sort()).toEqual([
      "endTime",
      "minutes",
      "removedAt",
      "removedById",
      "role",
      "startTime",
      "state",
    ]);
  });

  it("two responsibles adding the same person leave one line", async () => {
    const missionId = await create([]);
    const person = await volunteer();
    const add = (who: Actor) =>
      registerPeople(db, who, { missionId, personIds: [person.id] }, TODAY);
    const counts = await Promise.all([add(actor), add(other), add(actor), add(other)]);
    expect(counts.sort()).toEqual([0, 0, 0, 1]);
    expect(await linesOf(missionId)).toHaveLength(1);
  });

  it("waits for a change on the person, then applies the rule to her new state", async () => {
    const missionId = await create([]);
    const person = await volunteer();
    let adding: Promise<number> | undefined;
    await db.$transaction(async (tx) => {
      await tx.person.update({ where: { id: person.id }, data: { archivedAt: new Date() } });
      adding = registerPeople(db, actor, { missionId, personIds: [person.id] }, TODAY);
      adding.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await expect(adding).rejects.toThrow(REFUSED_PERSON);
    expect(await linesOf(missionId)).toEqual([]);
  });
});

describe("saveAttendance", () => {
  it("records states, roles and own hours, with the author", async () => {
    const people = await volunteers(3);
    const missionId = await create(people.map((p) => p.id));
    const [a, b, c] = await linesOf(missionId);
    if (!a || !b || !c) throw new Error("lines");
    const saved = await saveAttendance(
      db,
      other,
      {
        missionId,
        lines: [
          change(a.id, { role: "TRAINEE", startTime: "14:00", endTime: "15:30" }),
          // The hours of the mission: not her own.
          change(b.id, { startTime: "08:00", endTime: "16:00" }),
          // Absent: no hours.
          change(c.id, { state: "ABSENT", ...until("09:30") }),
        ],
      },
      TODAY,
    );
    expect(saved).toBe(3);
    expect(await linesOf(missionId)).toMatchObject([
      {
        state: "PRESENT",
        role: "TRAINEE",
        startTime: "14:00",
        endTime: "15:30",
        minutes: 90,
        updatedById: other.userId,
      },
      { state: "PRESENT", role: "VOLUNTEER", startTime: null, endTime: null, minutes: null },
      { state: "ABSENT", startTime: null, endTime: null, minutes: null },
    ]);
    const entries = (await auditOf(a.id)).filter((e) => e.action === "UPDATE");
    expect(entries.map((e) => e.field).sort()).toEqual([
      "endTime",
      "minutes",
      "role",
      "startTime",
      "state",
    ]);
    expect(entries.every((e) => e.actorId === other.userId)).toBe(true);
  });

  it("before the day, only the role changes", async () => {
    const { missionId, line } = await withOne({ date: TOMORROW });
    for (const state of ["PRESENT", "ABSENT"] as const) {
      await expect(
        saveAttendance(db, actor, { missionId, lines: [change(line.id, { state })] }, TODAY),
      ).rejects.toThrow(TOO_EARLY);
    }
    await saveAttendance(
      db,
      actor,
      { missionId, lines: [change(line.id, { state: "REGISTERED", role: "TRAINEE" })] },
      TODAY,
    );
    expect(await linesOf(missionId)).toMatchObject([{ state: "REGISTERED", role: "TRAINEE" }]);
  });

  it("the same save sent twice succeeds and writes nothing more", async () => {
    const { missionId, line } = await withOne();
    const input = { missionId, lines: [change(line.id, { role: "TRAINEE", ...until("09:30") })] };
    expect(await saveAttendance(db, actor, input, TODAY)).toBe(1);
    const [entries, [row]] = [await auditCount(), await linesOf(missionId)];
    expect(await saveAttendance(db, actor, input, TODAY)).toBe(0);
    expect(await auditCount()).toBe(entries);
    expect((await linesOf(missionId))[0]).toEqual(row);
  });

  it("a line sent back as loaded keeps its own hours, even equal to the new ones of the mission", async () => {
    const { missionId, line } = await withOne();
    await saveAttendance(db, actor, { missionId, lines: [change(line.id, until("10:00"))] }, TODAY);
    await updateMission(db, actor, { ...fields({ endTime: "10:00" }), missionId }, TODAY);
    const same = change(line.id, {
      from: "PRESENT",
      fromStartTime: "08:00",
      fromEndTime: "10:00",
      fromMinutes: 120,
      ...until("10:00"),
    });
    expect(await saveAttendance(db, other, { missionId, lines: [same] }, TODAY)).toBe(0);
    expect(await linesOf(missionId)).toMatchObject([{ minutes: 120, updatedById: actor.userId }]);
  });

  it("a line changed or removed since the page was loaded refuses the whole save", async () => {
    const people = await volunteers(2);
    const missionId = await create(people.map((p) => p.id));
    const [a, b] = await linesOf(missionId);
    if (!a || !b) throw new Error("lines");
    const both = {
      missionId,
      lines: [change(a.id), change(b.id)],
    };
    const save = (lines: AttendanceChange[]) =>
      saveAttendance(db, other, { missionId, lines }, TODAY);

    await save([change(b.id, { state: "ABSENT" })]);
    await expect(saveAttendance(db, actor, both, TODAY)).rejects.toThrow(STALE);
    expect((await linesOf(missionId))[0]?.state).toBe("REGISTERED");

    await removeFromMission(db, other, { missionId, attendanceId: b.id });
    await expect(
      saveAttendance(
        db,
        actor,
        { missionId, lines: [change(a.id), change(b.id, { from: "ABSENT", state: "ABSENT" })] },
        TODAY,
      ),
    ).rejects.toThrow(STALE);
    expect((await linesOf(missionId))[0]?.state).toBe("REGISTERED");
  });

  it("does not erase the role and hours another responsible just confirmed", async () => {
    const { missionId, line } = await withOne();
    await saveAttendance(
      db,
      other,
      { missionId, lines: [change(line.id, { role: "TRAINEE", ...until("09:30") })] },
      TODAY,
    );
    await expect(
      saveAttendance(db, actor, { missionId, lines: [change(line.id)] }, TODAY),
    ).rejects.toThrow(STALE);
    expect(await linesOf(missionId)).toMatchObject([{ role: "TRAINEE", minutes: 90 }]);
  });

  it("two opposite saves at once: one is refused, none is lost", async () => {
    const { missionId, line } = await withOne();
    const save = (who: Actor, state: "PRESENT" | "ABSENT") =>
      saveAttendance(db, who, { missionId, lines: [change(line.id, { state })] }, TODAY);
    const results = await Promise.allSettled([save(actor, "PRESENT"), save(other, "ABSENT")]);
    const failed = results.filter((r) => r.status === "rejected");
    expect(failed).toHaveLength(1);
    expect(String(failed[0]?.reason)).toContain(STALE);
    expect((await auditOf(line.id)).filter((e) => e.field === "state")).toHaveLength(1);
  });

  it("refuses the line of another mission, and the same line twice", async () => {
    const one = await withOne();
    const two = await withOne();
    await expect(
      saveAttendance(
        db,
        actor,
        { missionId: one.missionId, lines: [change(one.line.id), change(two.line.id)] },
        TODAY,
      ),
    ).rejects.toThrow(STALE);
    await expect(
      saveAttendance(
        db,
        actor,
        {
          missionId: one.missionId,
          lines: [change(one.line.id), change(one.line.id, { state: "ABSENT" })],
        },
        TODAY,
      ),
    ).rejects.toThrow(STALE);
    for (const { missionId } of [one, two]) {
      expect((await linesOf(missionId))[0]?.state).toBe("REGISTERED");
    }
  });
});

describe("who can be noted present", () => {
  const impossible: [string, Prisma.PersonUncheckedUpdateInput][] = [
    ["her integration undone", { status: "CANDIDATE" }],
    ["gone before the mission", { status: "LEFT", leftAt: YESTERDAY, leftReason: "MOVED" }],
  ];

  it.each(impossible)("%s: not present, but absent, another role or removed", async (_l, data) => {
    const { missionId, person, line } = await withOne();
    await db.person.update({ where: { id: person.id }, data });
    expect((await missionDetail(db, actor, missionId, TODAY))?.lines[0]?.canBePresent).toBe(false);
    const save = (over: Partial<AttendanceChange>) =>
      saveAttendance(db, actor, { missionId, lines: [change(line.id, over)] }, TODAY);
    await expect(save({})).rejects.toThrow(NOT_PRESENT);
    expect(await linesOf(missionId)).toEqual([line]);

    await save({ state: "REGISTERED", role: "TRAINEE" });
    await save({ fromRole: "TRAINEE", state: "ABSENT" });
    await expect(save({ from: "ABSENT" })).rejects.toThrow(NOT_PRESENT);
    await removeFromMission(db, actor, { missionId, attendanceId: line.id });
  });

  it("gone on the day, or archived since: she was there", async () => {
    for (const data of [
      { status: "LEFT", leftAt: TODAY, leftReason: "MOVED" },
      { archivedAt: new Date() },
    ] as const) {
      const { missionId, person, line } = await withOne();
      await db.person.update({ where: { id: person.id }, data });
      expect(await saveAttendance(db, actor, { missionId, lines: [change(line.id)] }, TODAY)).toBe(
        1,
      );
    }
  });

  it("a line already present keeps its hours editable", async () => {
    const { missionId, person, line } = await withOne();
    await saveAttendance(db, actor, { missionId, lines: [change(line.id)] }, TODAY);
    await db.person.update({ where: { id: person.id }, data: { status: "CANDIDATE" } });
    const hours = change(line.id, { from: "PRESENT", ...until("09:30") });
    expect(await saveAttendance(db, actor, { missionId, lines: [hours] }, TODAY)).toBe(1);
  });

  it("the date does not move past the departure of a present person", async () => {
    const person = await gone(YESTERDAY);
    const missionId = await create([person.id], { date: YESTERDAY });
    const move = (over: Partial<MissionInput>) =>
      updateMission(db, actor, { ...fields(over), missionId }, TODAY);
    await expect(move({ date: TODAY })).rejects.toThrow(NOT_PRESENT);
    await move({ date: day("2026-11-04") });
    await move({ date: YESTERDAY });
    // Absent, she blocks nothing.
    const [line] = await linesOf(missionId);
    const absent = change(line?.id ?? "", { from: "PRESENT", state: "ABSENT" });
    await saveAttendance(db, actor, { missionId, lines: [absent] }, TODAY);
    await move({ date: TODAY });
  });

  it("the other fields change even when a present person could not be added any more", async () => {
    const { missionId, person } = await withOne({ date: YESTERDAY });
    await db.person.update({ where: { id: person.id }, data: { status: "CANDIDATE" } });
    await updateMission(
      db,
      actor,
      { ...fields({ date: YESTERDAY, name: "Autre nom (fictif)" }), missionId },
      TODAY,
    );
  });

  it("a departure or a purge at the same moment comes first", async () => {
    const race = async (write: (tx: Prisma.TransactionClient, id: string) => Promise<unknown>) => {
      const { missionId, person, line } = await withOne();
      const runs: Promise<unknown>[] = [];
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${person.id} FOR UPDATE`;
        await write(tx, person.id);
        runs.push(saveAttendance(db, actor, { missionId, lines: [change(line.id)] }, TODAY));
        runs[0]?.catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      return { run: runs[0], missionId, line };
    };
    const left = await race((tx, id) =>
      tx.person.update({
        where: { id },
        data: { status: "LEFT", leftAt: YESTERDAY, leftReason: "MOVED" },
      }),
    );
    await expect(left.run).rejects.toThrow(NOT_PRESENT);
    const purged = await race((tx, id) => tx.person.delete({ where: { id } }));
    await expect(purged.run).rejects.toThrow(STALE);
    await expect(
      removeFromMission(db, actor, { missionId: purged.missionId, attendanceId: purged.line.id }),
    ).rejects.toThrow(STALE);
  });

  it("a removal waits for a purge, then says the list changed", async () => {
    const { missionId, person, line } = await withOne();
    let removal: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await tx.person.delete({ where: { id: person.id } });
      removal = removeFromMission(db, actor, { missionId, attendanceId: line.id });
      removal.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await expect(removal).rejects.toThrow(STALE);
  });
});

describe("two saves from the same loaded page: the second is refused", () => {
  const check = async (
    { missionId, line }: Awaited<ReturnType<typeof withOne>>,
    first: AttendanceChange,
    second: AttendanceChange,
  ) => {
    const save = (who: Actor, sent: AttendanceChange) =>
      saveAttendance(db, who, { missionId, lines: [sent] }, TODAY);
    expect(await save(actor, first)).toBe(1);
    const entries = await auditCount();
    // The same save again: nothing more.
    expect(await save(actor, first)).toBe(0);
    await expect(save(other, second)).rejects.toThrow(STALE);
    expect(await auditCount()).toBe(entries);
    const { state, role, startTime, endTime } = first;
    expect(await linesOf(missionId)).toMatchObject([
      { id: line.id, state, role, startTime, endTime },
    ]);
  };

  it("two different hours for a present person", async () => {
    const mission = await withOne({ date: YESTERDAY });
    const loaded = { from: "PRESENT", state: "PRESENT" } as const;
    await check(
      mission,
      change(mission.line.id, { ...loaded, ...until("09:30") }),
      change(mission.line.id, { ...loaded, ...until("10:00") }),
    );
  });

  it("two role changes for a registered person", async () => {
    const mission = await withOne({ date: TOMORROW });
    const loaded = { from: "REGISTERED", state: "REGISTERED" } as const;
    await check(
      mission,
      change(mission.line.id, { ...loaded, role: "TRAINEE" }),
      // Her role as loaded, sent back with the rest of the list.
      change(mission.line.id, { ...loaded, role: "VOLUNTEER" }),
    );
  });
});

describe("updateMission", () => {
  const update = (missionId: string, over: Partial<MissionInput>) =>
    updateMission(db, other, { ...fields(over), missionId }, TODAY);

  it("changes the fields, audits each one, and nothing when nothing changed", async () => {
    const missionId = await create([]);
    await update(missionId, { name: "Poste du lac (fictif)", place: null });
    expect(await db.mission.findUniqueOrThrow({ where: { id: missionId } })).toMatchObject({
      name: "Poste du lac (fictif)",
      place: null,
      createdById: actor.userId,
      updatedById: other.userId,
    });
    const entries = (await auditOf(missionId)).filter((e) => e.action === "UPDATE");
    expect(entries.map((e) => e.field).sort()).toEqual(["name", "place"]);
    expect(entries.every((e) => e.entity === "Mission" && e.actorId === other.userId)).toBe(true);
    await update(missionId, { name: "Poste du lac (fictif)", place: null });
    expect(await auditOf(missionId)).toHaveLength(3);
  });

  it("new hours are followed by everybody, and leave own hours as they are", async () => {
    const { missionId, line } = await withOne();
    await saveAttendance(db, actor, { missionId, lines: [change(line.id, until("09:30"))] }, TODAY);
    await update(missionId, { startTime: "20:00", endTime: "02:00" });
    expect((await linesOf(missionId))[0]).toMatchObject({ ...until("09:30"), minutes: 90 });
    const mission = await missionDetail(db, actor, missionId, TODAY);
    expect(mission).toMatchObject({ startTime: "20:00", endTime: "02:00", durationMinutes: 360 });
    const entries = (await auditOf(missionId)).filter((e) => e.action === "UPDATE");
    expect(entries.map((e) => e.field).sort()).toEqual(["durationMinutes", "endTime", "startTime"]);
  });

  it("does not take the hours, nor for whom, away from a mission that says them", async () => {
    const missionId = await create([]);
    await expect(
      updateMission(db, actor, { ...fields(), startTime: null, endTime: null, missionId }, TODAY),
    ).rejects.toThrow("Donne l'heure de début et l'heure de fin.");
    await expect(
      updateMission(db, actor, { ...fields(), organizer: null, missionId }, TODAY),
    ).rejects.toThrow("Choisis pour qui est la mission.");
    expect(await auditOf(missionId)).toHaveLength(1);
  });

  describe("an old mission, noted by its length", () => {
    const NONE = { startTime: null, endTime: null, organizer: null };
    const old = (data: Partial<Prisma.MissionUncheckedCreateInput> = {}) =>
      makeMission(db, {
        name: "Ancienne (fictif)",
        date: YESTERDAY,
        durationMinutes: 300,
        ...data,
      });

    it.each([
      ["without a start", {}],
      ["of more than a day", { startTime: "08:00", durationMinutes: 1500 }],
    ])("%s: keeps its length until somebody gives the hours", async (_label, data) => {
      const { id: missionId, durationMinutes, startTime } = await old(data);
      const input = { ...fields({ name: "Nom corrigé (fictif)", date: YESTERDAY }), missionId };
      await updateMission(db, actor, { ...input, ...NONE }, TODAY);
      expect(await db.mission.findUniqueOrThrow({ where: { id: missionId } })).toMatchObject({
        name: "Nom corrigé (fictif)",
        startTime,
        endTime: null,
        durationMinutes,
        organizer: null,
      });
      await updateMission(db, actor, input, TODAY);
      expect(await db.mission.findUniqueOrThrow({ where: { id: missionId } })).toMatchObject({
        startTime: "08:00",
        endTime: "16:00",
        durationMinutes: 480,
        organizer: "UL_VERSAILLES",
      });
    });

    it("a person's old length stays, whatever else changes, until her hours are given", async () => {
      const { id: missionId } = await old();
      const person = await volunteer();
      const { id } = await db.missionAttendance.create({
        data: { missionId, personId: person.id, state: "PRESENT", minutes: 180 },
      });
      const loaded = change(id, { from: "PRESENT", fromMinutes: 180 });
      const save = (over: Partial<AttendanceChange>) =>
        saveAttendance(db, actor, { missionId, lines: [{ ...loaded, ...over }] }, TODAY);
      expect(await save({ role: "TRAINEE" })).toBe(1);
      const row = async () => (await linesOf(missionId))[0];
      expect(await row()).toMatchObject({ role: "TRAINEE", startTime: null, minutes: 180 });
      // The mission gets its hours: hers were never said, her length does not move.
      await updateMission(db, actor, { ...fields({ date: YESTERDAY }), missionId }, TODAY);
      expect(await row()).toMatchObject({ startTime: null, minutes: 180 });
      await save({ fromRole: "TRAINEE", startTime: "09:00", endTime: "11:00" });
      expect(await row()).toMatchObject({ startTime: "09:00", endTime: "11:00", minutes: 120 });
    });

    it.each([
      ["without its hours", {}],
      ["with its hours", { startTime: "08:00", endTime: "13:00" }],
    ])("a person's old length can be dropped for the time of a mission %s", async (_l, data) => {
      const { id: missionId } = await old(data);
      const person = await volunteer();
      const { id } = await db.missionAttendance.create({
        data: { missionId, personId: person.id, state: "PRESENT", minutes: 180 },
      });
      const line = change(id, { from: "PRESENT", fromMinutes: 180, asMission: true });
      const save = () => saveAttendance(db, actor, { missionId, lines: [line] }, TODAY);
      expect(await save()).toBe(1);
      expect((await linesOf(missionId))[0]).toMatchObject({ startTime: null, minutes: null });
      expect(await save()).toBe(0);
    });

    it("the hours of the mission given to a person with an old length: she has none of her own", async () => {
      const { id: missionId } = await old();
      const person = await volunteer();
      const { id } = await db.missionAttendance.create({
        data: { missionId, personId: person.id, state: "PRESENT", minutes: 180 },
      });
      await updateMission(db, actor, { ...fields({ date: YESTERDAY }), missionId }, TODAY);
      const line = change(id, { from: "PRESENT", fromMinutes: 180, ...until("16:00") });
      await saveAttendance(db, actor, { missionId, lines: [line] }, TODAY);
      expect((await linesOf(missionId))[0]).toMatchObject({ startTime: null, minutes: null });
    });
  });

  describe("changed by somebody else since the page was opened", () => {
    const seen = fields();
    const save = (missionId: string, by: Actor, over: Partial<MissionInput>) =>
      changeMission(db, by, { ...fields(over), missionId, seen }, TODAY);

    it("writes nothing, and answers with the mission as it is and who changed it", async () => {
      const missionId = await create([]);
      expect(await save(missionId, other, { endTime: "18:00" })).toEqual({ status: "saved" });
      const entries = await auditCount();
      expect(await save(missionId, actor, { name: "Nom corrigé (fictif)" })).toEqual({
        status: "changed",
        mission: { ...fields({ endTime: "18:00" }), durationMinutes: 600 },
        by: "Camille Démo",
      });
      expect(await db.mission.findUniqueOrThrow({ where: { id: missionId } })).toMatchObject({
        name: "Poste du parc (fictif)",
        endTime: "18:00",
      });
      expect(await auditCount()).toBe(entries);
    });

    it.each<[string, Partial<MissionInput>]>([
      ["type", { type: "RESEAU" }],
      ["date", { date: YESTERDAY }],
      ["start", { startTime: "07:00" }],
      ["organizer", { organizer: "DT78" }],
      ["text of « Autre »", { organizer: "AUTRE", organizerOther: "UL fictive" }],
      ["place", { place: null }],
    ])("sees another %s", async (_label, over) => {
      const missionId = await create([]);
      await save(missionId, other, over);
      expect(await save(missionId, actor, { name: "Autre (fictif)" })).toMatchObject({
        status: "changed",
        mission: over,
      });
    });

    it("the same save sent twice is saved", async () => {
      const missionId = await create([]);
      await save(missionId, actor, { endTime: "18:00" });
      expect(await save(missionId, actor, { endTime: "18:00" })).toEqual({ status: "saved" });
    });

    it("an old mission given its hours meanwhile is changed too", async () => {
      const { id: missionId } = await makeMission(db, {
        ...fields(),
        startTime: null,
        endTime: null,
        durationMinutes: 300,
      });
      const none = { ...fields(), startTime: null, endTime: null };
      await changeMission(db, other, { ...fields(), missionId, seen: none }, TODAY);
      expect(
        await changeMission(db, actor, { ...none, name: "Autre", missionId, seen: none }, TODAY),
      ).toMatchObject({ status: "changed", mission: { endTime: "16:00", durationMinutes: 480 } });
    });
  });

  it("a mission with confirmed lines does not move to the future", async () => {
    for (const state of ["PRESENT", "ABSENT"] as const) {
      const { missionId, line } = await withOne();
      await saveAttendance(db, actor, { missionId, lines: [change(line.id, { state })] }, TODAY);
      await expect(update(missionId, { date: TOMORROW })).rejects.toThrow(CONFIRMED);
      await update(missionId, { date: YESTERDAY });
      // A removed line does not count.
      await removeFromMission(db, actor, { missionId, attendanceId: line.id });
      await update(missionId, { date: TOMORROW });
    }
  });

  it("a mission nobody has confirmed moves, and keeps its registered people", async () => {
    const { missionId } = await withOne();
    await update(missionId, { date: TOMORROW });
    await update(missionId, { date: YESTERDAY });
    expect((await linesOf(missionId))[0]?.state).toBe("REGISTERED");
  });
});

describe("cancelMission and removeFromMission", () => {
  it("a cancelled mission keeps its lines and refuses every write", async () => {
    const { missionId, line } = await withOne();
    const person = await volunteer();
    await cancelMission(db, other, { missionId, reason: "Météo (fictif)" });
    expect(await db.mission.findUniqueOrThrow({ where: { id: missionId } })).toMatchObject({
      cancelReason: "Météo (fictif)",
      cancelledById: other.userId,
    });
    expect((await auditOf(missionId)).at(-1)).toMatchObject({
      action: "CANCEL",
      entity: "Mission",
      actorId: other.userId,
      newValue: { reason: "Météo (fictif)" },
    });
    const [entries, lines] = [await auditCount(), await linesOf(missionId)];
    const writes = [
      () => cancelMission(db, actor, { missionId, reason: "Encore" }),
      () => updateMission(db, actor, { ...fields(), missionId }, TODAY),
      () => registerPeople(db, actor, { missionId, personIds: [person.id] }, TODAY),
      () => saveAttendance(db, actor, { missionId, lines: [change(line.id)] }, TODAY),
      () => removeFromMission(db, actor, { missionId, attendanceId: line.id }),
    ];
    for (const write of writes) await expect(write()).rejects.toThrow(CANCELLED);
    expect(await auditCount()).toBe(entries);
    expect(await linesOf(missionId)).toEqual(lines);
  });

  it("an unknown mission is refused by every write", async () => {
    const missionId = "nothing";
    for (const write of [
      () => cancelMission(db, actor, { missionId, reason: "Motif" }),
      () => updateMission(db, actor, { ...fields(), missionId }, TODAY),
      () => registerPeople(db, actor, { missionId, personIds: [] }, TODAY),
      () => saveAttendance(db, actor, { missionId, lines: [] }, TODAY),
      () => removeFromMission(db, actor, { missionId, attendanceId: "x" }),
    ]) {
      await expect(write()).rejects.toThrow(NOT_FOUND);
    }
  });

  it("removes a line once, with the author, and never deletes it", async () => {
    const { missionId, line } = await withOne();
    await removeFromMission(db, other, { missionId, attendanceId: line.id });
    const [row] = await linesOf(missionId);
    expect(row).toMatchObject({ id: line.id, removedById: other.userId });
    expect(row?.removedAt).not.toBeNull();
    const entries = (await auditOf(line.id)).filter((e) => e.action === "UPDATE");
    expect(entries.map((e) => e.field).sort()).toEqual(["removedAt", "removedById"]);
    // Sent twice: already done.
    await removeFromMission(db, actor, { missionId, attendanceId: line.id });
    expect(await linesOf(missionId)).toEqual([row]);
  });

  it("does not remove the line of another mission", async () => {
    const one = await withOne();
    const two = await withOne();
    await expect(
      removeFromMission(db, actor, { missionId: one.missionId, attendanceId: two.line.id }),
    ).rejects.toThrow(STALE);
    expect((await linesOf(two.missionId))[0]?.removedAt).toBeNull();
  });
});

describe("reading", () => {
  it("missionDetail: live lines by last name, counts without the removed ones", async () => {
    const people = [
      await volunteer({ firstName: "Zoé", lastName: "Élan" }),
      await volunteer({ firstName: "Ana", lastName: "Zeste", usageName: "Abri" }),
      await volunteer({ firstName: "Léo", lastName: "Fable" }),
      await volunteer({ firstName: "Max", lastName: "Dune" }),
    ];
    const missionId = await create(people.map((p) => p.id));
    const lines = await linesOf(missionId);
    const lineOf = (i: number) => lines.find((l) => l.personId === people[i]?.id)?.id ?? "";
    await saveAttendance(
      db,
      actor,
      { missionId, lines: [change(lineOf(0)), change(lineOf(1), { state: "ABSENT" })] },
      TODAY,
    );
    await removeFromMission(db, actor, { missionId, attendanceId: lineOf(3) });
    // She leaves and is archived: her line stays.
    await db.person.update({
      where: { id: people[2]?.id ?? "" },
      data: { status: "LEFT", leftAt: TODAY, leftReason: "MOVED", archivedAt: new Date() },
    });
    const detail = await missionDetail(db, actor, missionId, TODAY);
    expect(detail).toMatchObject({
      ...fields(),
      id: missionId,
      status: "TO_CONFIRM",
      registered: 1,
      present: 1,
      absent: 1,
      cancelReason: null,
    });
    expect(detail?.lines).toEqual([
      {
        id: lineOf(1),
        ref: people[1]?.ref,
        name: "Ana Abri",
        personStatus: "ACTIVE",
        archived: false,
        state: "ABSENT",
        role: "VOLUNTEER",
        precise: null,
        roles: [],
        startTime: null,
        endTime: null,
        minutes: null,
        canBePresent: true,
      },
      expect.objectContaining({ name: "Zoé Élan", state: "PRESENT" }),
      expect.objectContaining({
        name: "Léo Fable",
        personStatus: "LEFT",
        archived: true,
        canBePresent: true,
      }),
    ]);
    expect(await missionDetail(db, actor, "nothing", TODAY)).toBeNull();

    await cancelMission(db, actor, { missionId, reason: "Météo (fictif)" });
    const cancelled = await missionDetail(db, actor, missionId, TODAY);
    expect(cancelled).toMatchObject({
      status: "CANCELLED",
      cancelReason: "Météo (fictif)",
      registered: 0,
      present: 0,
      absent: 0,
    });
    expect(cancelled?.lines).toHaveLength(3);
  });

  describe("listMissions", () => {
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      await db.missionAttendance.deleteMany();
      await db.mission.deleteMany();
      const cancelled = {
        cancelledAt: new Date(),
        cancelledById: "user_test",
        cancelReason: "Météo (fictif)",
      };
      const make = async (
        key: string,
        date: Date,
        states: ("REGISTERED" | "PRESENT" | "ABSENT" | "REMOVED")[],
        data: Partial<Prisma.MissionUncheckedCreateInput> = {},
      ) => {
        const mission = await makeMission(db, { name: key, date, ...data });
        ids[key] = mission.id;
        for (const state of states) {
          const person = await volunteer();
          await db.missionAttendance.create({
            data: {
              missionId: mission.id,
              personId: person.id,
              ...(state === "REMOVED"
                ? { removedAt: new Date(), removedById: "user_test" }
                : { state }),
            },
          });
        }
      };
      await make("later", day("2026-12-01"), ["REGISTERED"], { type: "RESEAU" });
      await make("tomorrow", TOMORROW, ["REGISTERED", "REGISTERED", "REMOVED"]);
      await make("tomorrow cancelled", TOMORROW, ["REGISTERED"], {
        ...cancelled,
        startTime: "20:00",
      });
      await make("today empty", TODAY, []);
      await make("today emptied", TODAY, ["REMOVED"], { startTime: "10:00" });
      await make("today to confirm", TODAY, ["REGISTERED", "PRESENT"]);
      await make("today done", TODAY, ["PRESENT", "ABSENT"]);
      await make("old to confirm", day("2024-01-01"), ["REGISTERED"], { type: "RESEAU" });
      await make("yesterday done", YESTERDAY, ["PRESENT", "REMOVED"]);
      await make("yesterday cancelled", day("2026-11-04"), ["REGISTERED"], cancelled);
      await make("old empty", day("2024-01-01"), []);
    });

    const names = (rows: { name: string }[]) => rows.map((r) => r.name);

    it("puts each mission in its section, in order", async () => {
      const list = await listMissions(db, actor, { type: null, pastLimit: 50 }, TODAY);
      expect(names(list.toConfirm)).toEqual(["today to confirm", "old to confirm"]);
      expect(names(list.upcoming)).toEqual([
        "today emptied",
        "today empty",
        "tomorrow cancelled",
        "tomorrow",
        "later",
      ]);
      expect(names(list.past)).toEqual([
        "today done",
        "yesterday done",
        "yesterday cancelled",
        "old empty",
      ]);
      expect(list.morePast).toBe(false);
      // The sections of the SQL and the status of the pure rule agree.
      expect(list.toConfirm.every((m) => m.status === "TO_CONFIRM")).toBe(true);
      expect(list.upcoming.every((m) => ["UPCOMING", "CANCELLED"].includes(m.status))).toBe(true);
      expect(list.past.every((m) => ["DONE", "CANCELLED"].includes(m.status))).toBe(true);
    });

    it("keeps the missions of one organizer, with or without a type", async () => {
      const id = ids.tomorrow ?? "";
      await db.mission.update({ where: { id }, data: { organizer: "DT78" } });
      const of = async (type: "POSTE" | "RESEAU" | null) => {
        const q = { type, organizer: "DT78" as const, pastLimit: 50 };
        const list = await listMissions(db, actor, q, TODAY);
        return names([...list.toConfirm, ...list.upcoming, ...list.past]);
      };
      expect(await of(null)).toEqual(["tomorrow"]);
      expect(await of("POSTE")).toEqual(["tomorrow"]);
      expect(await of("RESEAU")).toEqual([]);
      await db.mission.update({ where: { id }, data: { organizer: null } });
    });

    it("counts neither the removed lines nor those of a cancelled mission", async () => {
      const list = await listMissions(db, actor, { type: null, pastLimit: 50 }, TODAY);
      const all = [...list.toConfirm, ...list.upcoming, ...list.past];
      const counts = (key: string) => {
        const m = all.find((row) => row.id === ids[key]);
        return m && [m.registered, m.present, m.absent];
      };
      expect(counts("tomorrow")).toEqual([2, 0, 0]);
      expect(counts("today emptied")).toEqual([0, 0, 0]);
      expect(counts("today to confirm")).toEqual([1, 1, 0]);
      expect(counts("yesterday done")).toEqual([0, 1, 0]);
      expect(counts("tomorrow cancelled")).toEqual([0, 0, 0]);
      expect(all.find((m) => m.id === ids["tomorrow cancelled"])?.cancelReason).toBe(
        "Météo (fictif)",
      );
      for (const m of all) {
        const cancelledAt = m.cancelReason === null ? null : TODAY;
        expect(m.status, m.name).toBe(missionStatus({ ...m, cancelledAt }, TODAY));
      }
    });

    it("limits the past only, and filters by type", async () => {
      const list = await listMissions(db, actor, { type: null, pastLimit: 1 }, TODAY);
      expect(names(list.past)).toEqual(["today done"]);
      expect(list.morePast).toBe(true);
      expect(list.toConfirm).toHaveLength(2);
      expect((await listMissions(db, actor, { type: null, pastLimit: 4 }, TODAY)).morePast).toBe(
        false,
      );
      const reseau = await listMissions(db, actor, { type: "RESEAU", pastLimit: 50 }, TODAY);
      expect(names(reseau.toConfirm)).toEqual(["old to confirm"]);
      expect(names(reseau.upcoming)).toEqual(["later"]);
      expect(reseau.past).toEqual([]);
    });

    it("a fixed number of queries, and no sensitive table", async () => {
      const queries: string[] = [];
      const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
      try {
        const run = async (fn: () => Promise<unknown>) => {
          queries.length = 0;
          await fn();
          expect(queries.join("\n")).not.toMatch(
            /person_sensitive|emergency_contacts|"documents"|"notes"/,
          );
          return queries.length;
        };
        const list = (type: "URGENCE" | null) =>
          run(() => listMissions(counted, actor, { type, pastLimit: 50 }, TODAY));
        const full = await list(null);
        expect(full).toBeLessThanOrEqual(4);
        expect(await list("URGENCE")).toBeLessThanOrEqual(full);
        const detail = (key: string) =>
          run(() => missionDetail(counted, actor, ids[key] ?? "", TODAY));
        expect(await detail("tomorrow")).toBe(await detail("later"));
        expect(await run(() => missionCandidates(counted, actor, {}))).toBeLessThanOrEqual(2);
      } finally {
        await counted.$disconnect();
      }
    });
  });

  it("missionCandidates: who can join, without those already on the list", async () => {
    const { missionId, person, line } = await withOne();
    const candidate = await makePerson(db);
    const archived = await volunteer({ archivedAt: new Date() });
    const goneBefore = await gone(YESTERDAY);
    const goneToday = await gone(TODAY);
    const ids = async (q: { missionId?: string }) =>
      (await missionCandidates(db, actor, q)).map((p) => p.id);

    const all = await ids({});
    expect(all).toEqual(expect.arrayContaining([person.id, goneBefore.id, goneToday.id]));
    for (const p of [candidate, archived]) expect(all).not.toContain(p.id);

    const free = await ids({ missionId });
    expect(free).toContain(goneToday.id);
    for (const p of [person, candidate, archived, goneBefore]) expect(free).not.toContain(p.id);
    await removeFromMission(db, actor, { missionId, attendanceId: line.id });
    expect(await ids({ missionId })).toContain(person.id);
    expect(await ids({ missionId: "nothing" })).toEqual([]);

    const row = (await missionCandidates(db, actor, { missionId })).find(
      (p) => p.id === goneToday.id,
    );
    expect(row).toEqual({
      id: goneToday.id,
      ref: goneToday.ref,
      firstName: goneToday.firstName,
      lastName: goneToday.lastName,
      status: "LEFT",
      leftAt: TODAY,
    });
  });
});

describe("a trainee on a « poste »", () => {
  const trainee = async () => {
    const person = await volunteer();
    await makeTrack(db, { personId: person.id, gearDoneOn: YESTERDAY });
    return person;
  };
  const roles = async (missionId: string) =>
    new Map((await linesOf(missionId)).map((l) => [l.personId, l.role]));

  it("gets the trainee role on a POSTE, not on another type; the others stay volunteers", async () => {
    const [t, v] = [await trainee(), await volunteer()];
    const poste = await create([t.id, v.id]);
    expect(await roles(poste)).toEqual(
      new Map([
        [t.id, "TRAINEE"],
        [v.id, "VOLUNTEER"],
      ]),
    );
    const other = await create([t.id], { type: "RESEAU" });
    expect(await roles(other)).toEqual(new Map([[t.id, "VOLUNTEER"]]));
  });

  it("also when she is added later, or again", async () => {
    const t = await trainee();
    const missionId = await create([]);
    await registerPeople(db, actor, { missionId, personIds: [t.id] }, TODAY);
    const [line] = await linesOf(missionId);
    expect(line?.role).toBe("TRAINEE");
    await db.missionAttendance.update({
      where: { id: line?.id ?? "" },
      data: { role: "VOLUNTEER", removedAt: new Date(), removedById: actor.userId },
    });
    await registerPeople(db, actor, { missionId, personIds: [t.id] }, TODAY);
    expect(await linesOf(missionId)).toMatchObject([{ role: "TRAINEE", removedAt: null }]);
  });

  it("an ended track is a volunteer", async () => {
    const v = await volunteer();
    await makeTrack(db, { personId: v.id, endedOn: new Date(), endReason: "NOT_AIMING" });
    expect(await roles(await create([v.id]))).toEqual(new Map([[v.id, "VOLUNTEER"]]));
  });

  const place = (personId: string, missionId: string) =>
    placeTrainee(db, actor, { personId, missionId }, TODAY);

  it("placeTrainee adds her, once", async () => {
    const t = await trainee();
    const missionId = await create([], { date: TOMORROW });
    await place(t.id, missionId);
    expect(await linesOf(missionId)).toMatchObject([{ role: "TRAINEE", state: "REGISTERED" }]);
    const audits = await auditCount();
    await place(t.id, missionId);
    expect(await auditCount()).toBe(audits);
  });

  it("placeTrainee changes the role of a line already there, traced under her line", async () => {
    const v = await volunteer();
    const missionId = await create([v.id], { date: TODAY });
    await makeTrack(db, { personId: v.id, gearDoneOn: YESTERDAY });
    await place(v.id, missionId);
    const [line] = await linesOf(missionId);
    expect(line?.role).toBe("TRAINEE");
    expect((await auditOf(line?.id ?? "")).at(-1)).toMatchObject({
      field: "role",
      oldValue: "VOLUNTEER",
      newValue: "TRAINEE",
    });
  });

  it("placeTrainee refuses a past or cancelled mission, another type, and somebody else", async () => {
    const t = await trainee();
    const past = await create([], { date: YESTERDAY });
    await expect(place(t.id, past)).rejects.toThrow("Choisis un poste à venir.");
    const other = await create([], { date: TOMORROW, type: "RESEAU" });
    await expect(place(t.id, other)).rejects.toThrow("Choisis un poste à venir.");
    const cancelled = await create([], { date: TOMORROW });
    await cancelMission(db, actor, { missionId: cancelled, reason: "Pluie" });
    await expect(place(t.id, cancelled)).rejects.toThrow(CANCELLED);
    const poste = await create([], { date: TOMORROW });
    await expect(place((await volunteer()).id, poste)).rejects.toThrow(
      "Son parcours n'est plus ouvert. Recharge la page.",
    );
    for (const id of [past, other, cancelled, poste]) expect(await linesOf(id)).toEqual([]);
  });

  it("placeTrainee waits for the gear", async () => {
    const v = await volunteer();
    await makeTrack(db, { personId: v.id, gearPlannedOn: YESTERDAY });
    const missionId = await create([], { date: TOMORROW });
    await expect(place(v.id, missionId)).rejects.toThrow(
      "Le poste vient après la découverte du matériel. Recharge la page.",
    );
    expect(await linesOf(missionId)).toEqual([]);
  });

  it.each(["TRAINEE", "VOLUNTEER"] as const)(
    "placeTrainee says that she is marked absent (%s)",
    async (role) => {
      const t = await trainee();
      const missionId = await create([t.id], { date: TODAY });
      await db.missionAttendance.updateMany({
        where: { missionId },
        data: { state: "ABSENT", role },
      });
      const audits = await auditCount();
      await expect(place(t.id, missionId)).rejects.toThrow(
        "Cette personne est notée absente à ce poste. Choisis-en un autre.",
      );
      expect(await linesOf(missionId)).toMatchObject([{ state: "ABSENT", role }]);
      expect(await auditCount()).toBe(audits);
    },
  );
});
