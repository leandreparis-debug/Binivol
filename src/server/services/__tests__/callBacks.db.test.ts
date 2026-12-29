import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { FollowUpKind } from "@/generated/prisma/enums";
import { createDb } from "@/server/db";
import { canSome, ForbiddenError } from "@/server/policy/can";
import type { Actor } from "@/server/policy/types";
import { peopleToCallBack } from "@/server/services/callBacks";
import { parametersOverview, saveParameter } from "@/server/services/parameters";
import { planFollowUp } from "@/server/services/followUps";
import { makeMission, makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

// The real policy, except in the test that makes it refuse (it allows every active account).
vi.mock(import("@/server/policy/can"), async (load) => {
  const real = await load();
  return { ...real, canSome: vi.fn(real.canSome) };
});

/** « À relancer » (rule 8 of lot 7), on fictional people made by each test. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
/** Exactly 3 months ago, and one day more. */
const LIMIT = "2026-08-06";
const BEFORE = "2026-08-05";
let actor: Actor;

beforeAll(async () => {
  const user = await makeUser(db);
  actor = { userId: user.id, name: user.name, email: user.email, profiles: new Set() };
  // The unit has noted its missions for a long time.
  await makeMission(db, { createdAt: new Date("2025-01-10T10:00:00Z"), date: day("2025-01-10") });
});

const clearSetting = () => db.setting.deleteMany({ where: { key: "CALL_BACK_MONTHS" } });
afterEach(clearSetting);
afterAll(clearSetting);

/** Somebody active, here for years, never seen: to call back. */
const volunteer = (data: Partial<Prisma.PersonUncheckedCreateInput> = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), entryDate: day("2020-01-01"), ...data });

async function went(
  personId: string,
  date: string,
  line: Partial<Prisma.MissionAttendanceUncheckedCreateInput> = {},
  mission: Partial<Prisma.MissionUncheckedCreateInput> = {},
) {
  const { id } = await makeMission(db, { date: day(date), ...mission });
  await db.missionAttendance.create({
    data: { missionId: id, personId, state: "PRESENT", ...line },
  });
}

const point = (personId: string, data: Partial<Prisma.FollowUpUncheckedCreateInput>) =>
  db.followUp.create({ data: { personId, kind: FollowUpKind.ANNUAL, ...data } });

const read = (today = TODAY) => peopleToCallBack(db, actor, today);
const listed = async (id: string, today = TODAY) =>
  (await read(today)).people.some((p) => p.id === id);

describe("who is to call back", () => {
  it("exactly 3 months ago is not listed, one day more is", async () => {
    const [onLimit, before] = [await volunteer(), await volunteer()];
    await went(onLimit.id, LIMIT);
    await went(before.id, BEFORE);
    expect(await listed(onLimit.id)).toBe(false);
    expect(await listed(before.id)).toBe(true);
    // 3 months before 31 May is the end of February.
    const spring = await volunteer();
    await went(spring.id, "2026-02-28");
    expect(await listed(spring.id, day("2026-05-31"))).toBe(false);
    expect(await listed(spring.id, day("2026-06-01"))).toBe(true);
  });

  it("a completed point counts, a planned or cancelled one does not", async () => {
    const [done, planned, cancelled] = [await volunteer(), await volunteer(), await volunteer()];
    await point(done.id, { doneAt: day("2026-10-01") });
    // Beyond 31 days: it takes nobody off the list.
    await point(planned.id, { scheduledAt: day("2026-12-20") });
    await point(cancelled.id, {
      doneAt: day("2026-10-01"),
      cancelledAt: new Date(),
      cancelReason: "test",
    });
    expect(await listed(done.id)).toBe(false);
    expect(await listed(planned.id)).toBe(true);
    expect(await listed(cancelled.id)).toBe(true);
  });

  it("an absence or a cancelled mission does not count", async () => {
    const people = await Promise.all([volunteer(), volunteer(), volunteer(), volunteer()]);
    const [absent, registered, removed, cancelled] = people.map((p) => p.id) as [
      string,
      string,
      string,
      string,
    ];
    await went(absent, "2026-10-10", { state: "ABSENT" });
    await went(registered, "2026-10-10", { state: "REGISTERED" });
    await went(removed, "2026-10-10", { removedAt: new Date(), removedById: actor.userId });
    await went(
      cancelled,
      "2026-10-10",
      {},
      { cancelledAt: new Date(), cancelledById: actor.userId, cancelReason: "test" },
    );
    for (const { id } of people) expect(await listed(id)).toBe(true);
  });

  it("arrived less than 3 months ago: not listed", async () => {
    const [recent, earlier, unknown] = [
      await volunteer({ entryDate: day(LIMIT) }),
      await volunteer({ entryDate: day(BEFORE) }),
      await volunteer({ entryDate: null }),
    ];
    expect(await listed(recent.id)).toBe(false);
    expect(await listed(earlier.id)).toBe(true);
    // Nothing known at all: listed.
    expect(await listed(unknown.id)).toBe(true);
  });

  it("a point planned within 31 days or overdue takes her off", async () => {
    const [overdue, last, after] = [await volunteer(), await volunteer(), await volunteer()];
    await point(overdue.id, { scheduledAt: day("2026-10-01") });
    await point(last.id, { scheduledAt: day("2026-12-07") });
    await point(after.id, { scheduledAt: day("2026-12-08") });
    expect(await listed(overdue.id)).toBe(false);
    expect(await listed(last.id)).toBe(false);
    expect(await listed(after.id)).toBe(true);
  });

  it("on pause: listed only near the planned return", async () => {
    const paused = (pauseUntil: Date | null) => volunteer({ status: "PAUSED", pauseUntil });
    expect(await listed((await paused(day("2026-12-08"))).id)).toBe(false);
    expect(await listed((await paused(day("2026-12-07"))).id)).toBe(true);
    expect(await listed((await paused(day("2026-10-01"))).id)).toBe(true);
    // No return planned: nobody else would think of her.
    expect(await listed((await paused(null)).id)).toBe(true);
    // The date of an old pause says nothing about somebody back.
    expect(await listed((await volunteer({ pauseUntil: day("2027-03-01") })).id)).toBe(true);
  });

  it("candidates, suspended, left and archived people are never listed", async () => {
    const people = [
      await makePerson(db, { status: "CANDIDATE", entryDate: day("2020-01-01") }),
      await volunteer({ status: "SUSPENDED" }),
      await volunteer({ status: "INACTIVE" }),
      await volunteer({ status: "LEFT", leftAt: day("2026-01-01") }),
      await volunteer({ archivedAt: new Date() }),
    ];
    for (const { id } of people) expect(await listed(id)).toBe(false);
  });
});

describe("the list", () => {
  it("the setting changes the list", async () => {
    const person = await volunteer();
    await went(person.id, "2026-07-01");
    expect((await read()).months).toBe(3);
    expect(await listed(person.id)).toBe(true);
    await saveParameter(db, actor, "CALL_BACK_MONTHS", "5");
    expect((await read()).months).toBe(5);
    expect(await listed(person.id)).toBe(false);
  });

  it("the page of the settings shows the default until somebody changes it", async () => {
    expect((await parametersOverview(db, actor)).CALL_BACK_MONTHS).toBe("3");
    await saveParameter(db, actor, "CALL_BACK_MONTHS", "5");
    expect((await parametersOverview(db, actor)).CALL_BACK_MONTHS).toBe("5");
  });

  it("nobody before countingSince + N months", async () => {
    const { id } = await volunteer();
    const missions = await db.mission.findMany({ select: { id: true, createdAt: true } });
    const start = async (createdAt: string) => {
      await db.mission.updateMany({ data: { createdAt: new Date(createdAt) } });
    };
    try {
      // 23:30 in London is already the 6th in Paris.
      await start("2026-08-05T23:30:00Z");
      expect(await read(day("2026-11-05"))).toEqual({
        months: 3,
        countingSince: day("2026-08-06"),
        startsOn: day("2026-11-06"),
        people: [],
      });
      expect(await listed(id, day("2026-11-06"))).toBe(true);
    } finally {
      for (const { id: missionId, createdAt } of missions) {
        await db.mission.update({ where: { id: missionId }, data: { createdAt } });
      }
    }
  });

  it("no mission noted yet: nobody, and no date", async () => {
    await volunteer();
    await db
      .$transaction(async (tx) => {
        await tx.missionAttendance.deleteMany();
        await tx.mission.deleteMany();
        expect(await peopleToCallBack(tx, actor, TODAY)).toEqual({
          months: 3,
          countingSince: null,
          startsOn: null,
          people: [],
        });
        throw new Error("rollback");
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.message !== "rollback") throw error;
      });
  });

  it("says what the page shows, never seen first, then the oldest", async () => {
    const recent = await volunteer({ firstName: "Zoé", usageName: "Dusage" });
    await went(recent.id, "2026-03-01");
    await point(recent.id, { doneAt: day("2026-04-02") });
    const older = await volunteer({ phone: "0639980011", email: "anne@exemple.test" });
    await went(older.id, "2025-02-01");
    await point(older.id, { scheduledAt: day("2027-03-01") });
    await point(older.id, { scheduledAt: day("2027-02-01") });
    const never = await volunteer({ entryDate: null });
    const { people } = await read();
    const of = (id: string) => people.findIndex((p) => p.id === id);
    expect(of(never.id)).toBeLessThan(of(older.id));
    expect(of(older.id)).toBeLessThan(of(recent.id));
    expect(people[of(recent.id)]).toEqual({
      id: recent.id,
      ref: recent.ref,
      name: "Zoé Dusage",
      phone: null,
      email: null,
      status: "ACTIVE",
      pauseUntil: null,
      lastMission: day("2026-03-01"),
      lastFollowUp: day("2026-04-02"),
      openPoint: null,
    });
    expect(people[of(older.id)]).toMatchObject({
      phone: "0639980011",
      email: "anne@exemple.test",
      lastFollowUp: null,
      // The one « Planifier » moves: the earliest.
      openPoint: day("2027-02-01"),
    });
    await planFollowUp(
      db,
      actor,
      { personId: older.id, date: day("2026-11-13"), seenDate: day("2027-02-01") },
      TODAY,
    );
    expect(await listed(older.id)).toBe(false);
  });

  it("the same list for every account; refused without the right", async () => {
    const other: Actor = { ...actor, profiles: new Set(["ACTION"]) };
    expect(await peopleToCallBack(db, other, TODAY)).toEqual(await read());
    vi.mocked(canSome).mockReturnValueOnce(false);
    await expect(read()).rejects.toThrow(ForbiddenError);
  });

  it("fixed number of queries, whatever the people; no sensitive table", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const count = async () => {
        queries.length = 0;
        await peopleToCallBack(counted, actor, TODAY);
        expect(queries.join("\n")).not.toMatch(/person_sensitive|emergency_contacts|summary/);
        return queries.length;
      };
      const before = await count();
      for (let i = 0; i < 5; i += 1) await went((await volunteer()).id, "2025-03-01");
      expect(await count()).toBe(before);
      expect(before).toBeLessThanOrEqual(4);
    } finally {
      await counted.$disconnect();
    }
  });
});
