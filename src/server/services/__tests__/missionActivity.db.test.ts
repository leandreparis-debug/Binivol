import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { PersonStatus } from "@/generated/prisma/enums";
import { loadActor } from "@/server/auth/loadActor";
import { createDb, type DbOrTx } from "@/server/db";
import { authorize, ForbiddenError } from "@/server/policy/can";
import type { Actor } from "@/server/policy/types";
import {
  countingSince,
  doneLines,
  lastMissionSql,
  missionSummaries,
  noMissionSql,
  peopleWithoutMission,
  periodRange,
  personActivity,
  tallyLines,
} from "@/server/services/missionActivity";
import { purgePeople } from "@/server/services/purge";
import type { StorageService } from "@/server/storage/types";
import { makeMission, makePerson, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";

// The real policy, except in the test that makes it refuse (it allows every active account).
vi.mock(import("@/server/policy/can"), async (load) => {
  const real = await load();
  return { ...real, authorize: vi.fn(real.authorize) };
});

/** Who did what, on fictional data: the seed, plus the people of each test. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const TOMORROW = day("2026-11-07");
const SINCE = day("2026-05-06");
const YEAR = periodRange("12mois", TODAY);
/** Everything ever done. */
const EVER = { from: day("2000-01-01"), to: TOMORROW };

const actors: Actor[] = [];
let actor: Actor;
let sinceWithoutMission: Date | null;

beforeAll(async () => {
  const nobody: Actor = { userId: "x", name: "X", email: "x@binivol.test", profiles: new Set() };
  sinceWithoutMission = await countingSince(db, nobody);
  await seedDemo(db, { today: TODAY });
  for (const { key } of USERS) {
    const user = await db.user.findUnique({ where: { email: seedUserEmail(key) } });
    const loaded = user && (await loadActor(db, user.id));
    if (loaded) actors.push(loaded);
  }
  const [first] = actors;
  if (!first) throw new Error("no account");
  actor = first;
}, 180_000);

afterEach(() => {
  vi.useRealTimers();
});

type PersonData = Partial<Prisma.PersonUncheckedCreateInput>;
type LineData = Partial<Prisma.MissionAttendanceUncheckedCreateInput>;

const volunteer = (data: PersonData = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), entryDate: day("2020-01-01"), ...data });
const join = (missionId: string, personId: string, data: LineData = {}) =>
  db.missionAttendance.create({ data: { missionId, personId, state: "PRESENT", ...data } });
/** A mission of 8 hours with this person on its list. */
async function went(
  personId: string,
  date: string,
  line: LineData = {},
  mission: Partial<Prisma.MissionUncheckedCreateInput> = {},
) {
  const created = await makeMission(db, { date: day(date), ...mission });
  await join(created.id, personId, line);
  return created;
}
const removal = { removedAt: new Date("2026-11-06T09:00:00.000Z"), removedById: "somebody" };
const cancellation = {
  cancelledAt: new Date("2026-11-06T09:00:00.000Z"),
  cancelledById: "somebody",
  cancelReason: "Annulée (fictif)",
};
const linesOf = async (personId: string, range = YEAR, today = TODAY) =>
  (await doneLines(db, actor, { range }, today)).filter((l) => l.personId === personId);
const summaryOf = async (personId: string) =>
  (await missionSummaries(db, actor, [personId], TODAY)).get(personId);
async function activityOf(personId: string, limit?: number) {
  const activity = await personActivity(db, actor, personId, { limit }, TODAY);
  if (!activity) throw new Error("no activity");
  return activity;
}
const idleIds = async (since = SINCE, statuses?: PersonStatus[]) =>
  (await peopleWithoutMission(db, actor, { since, statuses }, TODAY)).map((p) => p.id);

describe("what counts", () => {
  it("ignores REGISTERED, ABSENT, removed lines and cancelled missions", async () => {
    const p = await volunteer();
    await went(p.id, "2026-11-02", { state: "REGISTERED" });
    await went(p.id, "2026-11-02", { state: "ABSENT" });
    await went(p.id, "2026-11-02", removal);
    await went(p.id, "2026-11-02", {}, cancellation);
    expect(await linesOf(p.id)).toEqual([]);
    expect(await summaryOf(p.id)).toBeUndefined();
    expect(await activityOf(p.id)).toMatchObject({ last: null, year: tallyLines([]) });

    const done = await went(p.id, "2026-11-01", { role: "TRAINEE" }, { type: "RESEAU" });
    expect(await linesOf(p.id)).toEqual([
      {
        missionId: done.id,
        personId: p.id,
        type: "RESEAU",
        date: day("2026-11-01"),
        minutes: 480,
        role: "TRAINEE",
      },
    ]);
    const summary = await summaryOf(p.id);
    expect(summary).toMatchObject({ last: day("2026-11-01"), year: { missions: 1, minutes: 480 } });
    const activity = await activityOf(p.id);
    expect(activity.year).toEqual(summary?.year);
    expect(activity.last).toEqual({ missionId: done.id, name: done.name, date: done.date });
    expect(activity.months.at(-1)).toMatchObject({ month: "2026-11", missions: 1, current: true });
  });

  it("a person removed then added again counts once", async () => {
    const p = await volunteer();
    const { id } = await went(p.id, "2026-10-03", removal);
    expect(await linesOf(p.id)).toHaveLength(0);
    await db.missionAttendance.updateMany({
      where: { missionId: id, personId: p.id },
      data: { removedAt: null, removedById: null },
    });
    expect(await linesOf(p.id)).toHaveLength(1);
    expect(await summaryOf(p.id)).toMatchObject({ year: { missions: 1, minutes: 480 } });
  });

  it("own minutes win over the duration, and a new duration moves only the others", async () => {
    const own = await volunteer();
    const other = await volunteer();
    const mission = await went(own.id, "2026-10-04", { minutes: 90 });
    await join(mission.id, other.id);
    const minutes = async () =>
      Promise.all(
        [own, other].map(async (p) => {
          const { missions, year } = await activityOf(p.id);
          return [(await linesOf(p.id))[0]?.minutes, missions[0]?.minutes, year.minutes];
        }),
      );
    expect(await minutes()).toEqual([
      [90, 90, 90],
      [480, 480, 480],
    ]);
    await db.mission.update({ where: { id: mission.id }, data: { durationMinutes: 600 } });
    expect(await minutes()).toEqual([
      [90, 90, 90],
      [600, 600, 600],
    ]);
  });

  it("counts people paused, suspended, left or archived since", async () => {
    const since: PersonData[] = [
      { status: "PAUSED" },
      { status: "SUSPENDED" },
      { status: "INACTIVE" },
      { status: "LEFT", leftAt: day("2026-10-20"), leftReason: "MOVED" },
      { archivedAt: new Date("2026-10-20T10:00:00.000Z") },
    ];
    for (const data of since) {
      const p = await volunteer(data);
      await went(p.id, "2026-10-05");
      expect(await linesOf(p.id), JSON.stringify(data)).toHaveLength(1);
      expect(await summaryOf(p.id)).toMatchObject({ year: { missions: 1 } });
    }
  });

  it("today counts, tomorrow does not", async () => {
    const p = await volunteer();
    await went(p.id, "2026-11-07");
    const wide = { from: YEAR.from, to: day("2027-01-01") };
    expect(await linesOf(p.id, wide)).toEqual([]);
    expect(await summaryOf(p.id)).toBeUndefined();
    expect((await activityOf(p.id)).last).toBeNull();
    expect(await idleIds()).toContain(p.id);
    await went(p.id, "2026-11-06");
    expect(await linesOf(p.id, wide)).toHaveLength(1);
    expect(await summaryOf(p.id)).toMatchObject({ last: TODAY, year: { missions: 1 } });
    expect((await activityOf(p.id)).last?.date).toEqual(TODAY);
    expect(await idleIds()).not.toContain(p.id);
  });

  it("the first day of the range counts, the end does not, and the type filters", async () => {
    const p = await volunteer();
    for (const d of ["2026-08-31", "2026-09-01", "2026-09-30", "2026-10-01"]) await went(p.id, d);
    const range = { from: day("2026-09-01"), to: day("2026-10-01") };
    expect((await linesOf(p.id, range)).map((l) => l.date)).toEqual([
      day("2026-09-01"),
      day("2026-09-30"),
    ]);
    const count = async (type: "POSTE" | "URGENCE" | null) =>
      (await doneLines(db, actor, { range, type }, TODAY)).filter((l) => l.personId === p.id)
        .length;
    expect([await count("POSTE"), await count("URGENCE"), await count(null)]).toEqual([2, 0, 2]);
  });

  it("midnight in Paris decides the day, not UTC", async () => {
    const p = await volunteer();
    await went(p.id, "2026-11-06");
    const at = async (now: string) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
      const lines = await doneLines(db, actor, {
        range: { from: YEAR.from, to: day("2027-01-01") },
      });
      const last = (await personActivity(db, actor, p.id))?.last ?? null;
      const summary = (await missionSummaries(db, actor, [p.id])).has(p.id);
      const idle = (await peopleWithoutMission(db, actor, { since: SINCE })).map((i) => i.id);
      return [lines.some((l) => l.personId === p.id), last !== null, summary, !idle.includes(p.id)];
    };
    // 23:30 on the 5th in Paris, then 00:30 on the 6th: still the 5th in UTC.
    expect(await at("2026-11-05T22:30:00.000Z")).toEqual([false, false, false, false]);
    expect(await at("2026-11-05T23:30:00.000Z")).toEqual([true, true, true, true]);
  });
});

describe("personActivity", () => {
  it("lists every live line, upcoming included, latest first, with more to come", async () => {
    const p = await volunteer();
    const old = await went(p.id, "2024-02-01", {}, { name: "old" });
    await went(
      p.id,
      "2026-11-20",
      { state: "REGISTERED" },
      {
        name: "upcoming",
        place: "Parc",
        organizer: "AUTRE",
        organizerOther: "UL fictive",
      },
    );
    await went(p.id, "2026-10-08", { state: "ABSENT" }, { name: "absent" });
    await went(p.id, "2026-10-09", {}, { name: "morning", startTime: "08:00" });
    await went(p.id, "2026-10-09", {}, { name: "evening", startTime: "19:00" });
    await went(p.id, "2026-10-09", {}, { name: "no time" });
    await went(p.id, "2026-10-10", {}, { name: "cancelled", ...cancellation });
    await went(p.id, "2026-10-10", removal, { name: "removed" });
    const all = await activityOf(p.id);
    expect(all.missions.map((m) => m.name)).toEqual([
      "upcoming",
      "evening",
      "morning",
      "no time",
      "absent",
      "old",
    ]);
    expect(all.more).toBe(false);
    expect(all.missions[0]).toMatchObject({
      type: "POSTE",
      date: day("2026-11-20"),
      startTime: null,
      place: "Parc",
      organizer: "AUTRE",
      organizerOther: "UL fictive",
      state: "REGISTERED",
      role: "VOLUNTEER",
      minutes: 480,
    });
    expect(all).toMatchObject({ range: YEAR, year: { missions: 3 }, last: { name: "evening" } });
    const two = await activityOf(p.id, 2);
    expect(two.missions.map((m) => m.name)).toEqual(["upcoming", "evening"]);
    expect(two.more).toBe(true);
    expect((await activityOf(p.id, 6)).more).toBe(false);
    expect(old.name).toBe("old");
  });

  it("the last mission has no lower limit, and an unknown person gives null", async () => {
    const p = await volunteer();
    await went(p.id, "2023-02-01", {}, { name: "long ago" });
    const activity = await activityOf(p.id);
    expect(activity.last).toMatchObject({ name: "long ago", date: day("2023-02-01") });
    expect(activity.year.missions).toBe(0);
    expect(activity.months).toHaveLength(12);
    expect(await personActivity(db, actor, "nobody", {}, TODAY)).toBeNull();
  });
});

describe("missionSummaries", () => {
  it("leaves out a person without any mission", async () => {
    const [never, old, recent] = [await volunteer(), await volunteer(), await volunteer()];
    await went(old.id, "2023-03-01");
    await went(recent.id, "2026-10-11", {}, { type: "AUTRE" });
    const map = await missionSummaries(db, actor, [never.id, old.id, recent.id], TODAY);
    expect([...map.keys()].sort()).toEqual([old.id, recent.id].sort());
    expect(map.get(old.id)).toEqual({ last: day("2023-03-01"), year: tallyLines([]) });
    expect(map.get(recent.id)).toMatchObject({ year: { missions: 1, byType: { AUTRE: 1 } } });
    expect(await missionSummaries(db, actor, [], TODAY)).toEqual(new Map());
  });
});

describe("peopleWithoutMission", () => {
  it("without a mission: never, before `since`, on `since` (not listed)", async () => {
    const [never, before, on] = [
      await volunteer({ firstName: "Zoé", lastName: "Aaa", usageName: "Bbb" }),
      await volunteer(),
      await volunteer(),
    ];
    await went(before.id, "2026-05-05");
    await went(on.id, "2026-05-06");
    const list = await peopleWithoutMission(db, actor, { since: SINCE }, TODAY);
    const ids = list.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([never.id, before.id]));
    expect(ids).not.toContain(on.id);
    expect(list.find((p) => p.id === never.id)).toEqual({
      id: never.id,
      ref: never.ref,
      name: "Zoé Bbb",
      status: "ACTIVE",
      entryDate: day("2020-01-01"),
      last: null,
    });
    expect(list.find((p) => p.id === before.id)?.last).toEqual(day("2026-05-05"));
  });

  it("never comes first, then the oldest mission, then the name", async () => {
    const make = (lastName: string) => volunteer({ status: "SUSPENDED", lastName });
    const [b, a, older, newer] = [
      await make("Tri B"),
      await make("Tri A"),
      await make("Tri D"),
      await make("Tri C"),
    ];
    await went(older.id, "2025-01-01");
    await went(newer.id, "2025-02-01");
    const mine = [a.id, b.id, older.id, newer.id];
    expect((await idleIds(SINCE, ["SUSPENDED"])).filter((id) => mine.includes(id))).toEqual(mine);
  });

  it("a newcomer of 2 months is not listed for 6 months", async () => {
    const recent = await volunteer({ entryDate: day("2026-09-06") });
    const onTheDay = await volunteer({ entryDate: SINCE });
    const unknown = await volunteer({ entryDate: null });
    const ids = await idleIds();
    expect(ids).not.toContain(recent.id);
    expect(ids).toEqual(expect.arrayContaining([onTheDay.id, unknown.id]));
  });

  it("a registered or absent person is still without a mission", async () => {
    const [registered, absent] = [await volunteer(), await volunteer()];
    await went(registered.id, "2026-10-12", { state: "REGISTERED" });
    await went(absent.id, "2026-10-12", { state: "ABSENT" });
    expect(await idleIds()).toEqual(expect.arrayContaining([registered.id, absent.id]));
  });

  it("only active people by default, the statuses asked for otherwise, never an archived one", async () => {
    const paused = await volunteer({ status: "PAUSED" });
    const active = await volunteer();
    const archived = await volunteer({ archivedAt: new Date() });
    const byDefault = await idleIds();
    expect(byDefault).toContain(active.id);
    expect(byDefault).not.toContain(paused.id);
    expect(byDefault).not.toContain(archived.id);
    const asked = await idleIds(SINCE, ["PAUSED"]);
    expect(asked).toContain(paused.id);
    expect(asked).not.toContain(active.id);
  });
});

describe("on the whole seed", () => {
  it("noMissionSql and lastMissionSql agree with the functions, person by person, on the seed", async () => {
    const rows = await db.$queryRaw<
      {
        id: string;
        status: PersonStatus;
        archived: boolean;
        entryDate: Date | null;
        idle: boolean;
        last: Date | null;
      }[]
    >`
      SELECT p.id, p.status::text AS status, p.archived_at IS NOT NULL AS archived,
        p.entry_date AS "entryDate",
        ${noMissionSql(SINCE, TODAY)} AS idle, ${lastMissionSql(TODAY)} AS last
      FROM persons p`;
    const lines = await doneLines(db, actor, { range: EVER }, TODAY);
    const ids = rows.map((r) => r.id);
    const summaries = await missionSummaries(db, actor, ids, TODAY);
    const idle = new Map(
      (
        await peopleWithoutMission(
          db,
          actor,
          { since: SINCE, statuses: Object.values(PersonStatus) },
          TODAY,
        )
      ).map((p) => [p.id, p.last]),
    );
    const active = new Set(await idleIds());
    expect(rows.length).toBeGreaterThan(60);
    expect(new Set(rows.map((r) => r.idle))).toEqual(new Set([true, false]));
    for (const r of rows) {
      const hers = lines.filter((l) => l.personId === r.id);
      const last = hers.map((l) => l.date).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      expect(r.last, r.id).toEqual(last);
      expect(r.idle, r.id).toBe(last === null || last < SINCE);
      expect(summaries.get(r.id)?.last ?? null, r.id).toEqual(last);
      expect(summaries.get(r.id)?.year ?? tallyLines([]), r.id).toEqual(
        tallyLines(hers.filter((l) => l.date >= YEAR.from)),
      );
      const activity = await activityOf(r.id);
      expect(activity.last?.date ?? null, r.id).toEqual(last);
      expect(activity.year, r.id).toEqual(summaries.get(r.id)?.year ?? tallyLines([]));
      // Listed if and only if she should be, for every status and for the active ones alone.
      const here = r.entryDate === null || r.entryDate <= SINCE;
      const listed = r.idle && !r.archived && here;
      expect(idle.has(r.id), r.id).toBe(listed);
      expect(active.has(r.id), r.id).toBe(listed && r.status === "ACTIVE");
      if (listed) expect(idle.get(r.id), r.id).toEqual(last);
    }
  });

  it("same result for every account", async () => {
    const someone = (await doneLines(db, actor, { range: YEAR }, TODAY))[0]?.personId ?? "";
    const read = async (who: Actor) => ({
      lines: await doneLines(db, who, { range: YEAR }, TODAY),
      idle: await peopleWithoutMission(db, who, { since: SINCE }, TODAY),
      summaries: await missionSummaries(db, who, [someone], TODAY),
      activity: await personActivity(db, who, someone, {}, TODAY),
      since: await countingSince(db, who),
    });
    expect(actors.length).toBeGreaterThan(5);
    const expected = await read(actor);
    expect(expected.lines.length).toBeGreaterThan(0);
    expect(expected.activity?.year.missions).toBeGreaterThan(0);
    for (const who of actors) expect(await read(who), who.name).toEqual(expected);
  });

  it("fixed number of queries for 1 or 50 people, no sensitive table", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const run = async (fn: (on: DbOrTx) => Promise<unknown>) => {
        queries.length = 0;
        await fn(counted);
        expect(queries.join("\n")).not.toMatch(
          /person_sensitive|emergency_contacts|"documents"|"notes"/,
        );
        return queries.length;
      };
      const people = await db.person.findMany({ take: 50, select: { id: true } });
      const ids = people.map((p) => p.id);
      expect(ids).toHaveLength(50);
      const summaries = (n: number) =>
        run((on) => missionSummaries(on, actor, ids.slice(0, n), TODAY));
      expect(await summaries(1)).toBe(await summaries(50));
      expect(await summaries(50)).toBeLessThanOrEqual(3);
      const lines = (range: typeof YEAR) => run((on) => doneLines(on, actor, { range }, TODAY));
      expect(await lines({ from: TODAY, to: TODAY })).toBe(await lines(EVER));
      const idle = (statuses?: PersonStatus[]) =>
        run((on) => peopleWithoutMission(on, actor, { since: SINCE, statuses }, TODAY));
      expect(await idle([])).toBe(await idle(Object.values(PersonStatus)));
      const busy = (await doneLines(db, actor, { range: YEAR }, TODAY))[0]?.personId ?? "";
      const never = await volunteer();
      const activity = (id: string) => run((on) => personActivity(on, actor, id, {}, TODAY));
      expect(await activity(busy)).toBe(await activity(never.id));
      expect(await run((on) => countingSince(on, actor))).toBe(1);
    } finally {
      await counted.$disconnect();
    }
  });
});

describe("countingSince", () => {
  it("is the Paris day the first mission was entered, whatever its own date, or null", async () => {
    expect(sinceWithoutMission).toBeNull();
    await makeMission(db, {
      date: day("2020-06-01"),
      createdAt: new Date("2025-01-14T23:30:00.000Z"),
    });
    expect(await countingSince(db, actor)).toEqual(day("2025-01-15"));
  });
});

it("every read asks the policy first, and reads no mission when it refuses", async () => {
  const id = (await volunteer()).id;
  const queries: string[] = [];
  const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
  vi.mocked(authorize).mockImplementation((_actor, action) => {
    throw new ForbiddenError(action, "refus (test)");
  });
  try {
    const reads = [
      () => doneLines(counted, actor, { range: YEAR }, TODAY),
      () => peopleWithoutMission(counted, actor, { since: SINCE }, TODAY),
      () => missionSummaries(counted, actor, [id], TODAY),
      () => personActivity(counted, actor, id, {}, TODAY),
      () => countingSince(counted, actor),
    ];
    for (const read of reads) {
      await expect(read()).rejects.toMatchObject({ action: "mission.manage" });
    }
    expect(queries).toEqual([]);
    // The person page rule applies to the person too.
    vi.mocked(authorize).mockImplementation((_actor, action) => {
      if (action === "person.directory.read") throw new ForbiddenError(action, "refus (test)");
    });
    await expect(personActivity(counted, actor, id, {}, TODAY)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(queries.join("\n")).not.toContain("mission_attendances");
  } finally {
    vi.mocked(authorize).mockReset();
    await counted.$disconnect();
  }
});

it("a purge removes her lines from every figure", async () => {
  const [purged, other] = [await volunteer(), await volunteer()];
  const shared = await went(purged.id, "2026-10-14");
  await join(shared.id, other.id);
  const alone = await went(purged.id, "2026-10-15");
  const storage: StorageService = {
    driver: "memory",
    put: () => Promise.resolve(),
    get: () => Promise.reject(new Error("absent")),
    delete: () => Promise.resolve(),
  };
  const early = { reason: "Demande d'effacement (fictive)" };
  await purgePeople(db, storage, actor, { personIds: [purged.id], early }, TODAY);
  const left = (await doneLines(db, actor, { range: YEAR }, TODAY)).filter((l) =>
    [shared.id, alone.id].includes(l.missionId),
  );
  expect(left.map((l) => [l.missionId, l.personId])).toEqual([[shared.id, other.id]]);
  expect(await summaryOf(purged.id)).toBeUndefined();
  expect(await personActivity(db, actor, purged.id, {}, TODAY)).toBeNull();
  expect(await idleIds(SINCE, Object.values(PersonStatus))).not.toContain(purged.id);
});
