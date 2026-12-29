import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { MissionType } from "@/generated/prisma/enums";
import { loadActor } from "@/server/auth/loadActor";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import { createDb, type DbOrTx } from "@/server/db";
import { authorize, ForbiddenError } from "@/server/policy/can";
import type { Actor } from "@/server/policy/types";
import {
  ACTIVITY_BANDS,
  activityFigures,
  activityList,
  type ActivityListQuery,
  type ActivityQuery,
} from "@/server/services/activityFigures";
import { personActivity } from "@/server/services/missionActivity";
import { makeMission, makePerson, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";

// The real policy, except in the test that makes it refuse (it allows every active account).
vi.mock(import("@/server/policy/can"), async (load) => {
  const real = await load();
  return { ...real, authorize: vi.fn(real.authorize) };
});

/** The figures of « Activité » and the lists they open, on the seed plus the people of each test. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const TYPES: (MissionType | null)[] = [null, "POSTE", "RESEAU", "URGENCE", "AUTRE"];
const BASE: ActivityQuery = { periode: "12mois", type: null, tri: "missions" };

const actors: Actor[] = [];
let actor: Actor;

const figures = (q: Partial<ActivityQuery> = {}, on: DbOrTx = db, today = TODAY) =>
  activityFigures(on, actor, { ...BASE, ...q }, today);
const list = (
  voir: ActivityListQuery["voir"],
  q: Partial<ActivityListQuery> = {},
  on: DbOrTx = db,
  today = TODAY,
) =>
  activityList(
    on,
    actor,
    { ...BASE, mois: null, personne: null, tranche: null, ...q, voir },
    today,
  );

async function missions(...args: Parameters<typeof list>) {
  const found = await list(...args);
  if (found.kind !== "missions") throw new Error("a list of missions was expected");
  return found.rows;
}
async function people(...args: Parameters<typeof list>) {
  const found = await list(...args);
  if (found.kind !== "people") throw new Error("a list of people was expected");
  return found.rows;
}
const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);

type PersonData = Partial<Prisma.PersonUncheckedCreateInput>;
const volunteer = (data: PersonData = {}, on: DbOrTx = db) =>
  makePerson(on, { status: "ACTIVE", nivol: testNivol(), entryDate: day("2020-01-01"), ...data });
const join = (
  missionId: string,
  personId: string,
  data: Partial<Prisma.MissionAttendanceUncheckedCreateInput> = {},
) => db.missionAttendance.create({ data: { missionId, personId, state: "PRESENT", ...data } });

/** Runs on data that is put back afterwards. */
async function undone(run: (tx: DbOrTx) => Promise<void>) {
  const stop = new Error("rollback");
  await db
    .$transaction(
      async (tx) => {
        await run(tx);
        throw stop;
      },
      { timeout: 30_000 },
    )
    .catch((error: unknown) => {
      if (error !== stop) throw error;
    });
}

beforeAll(async () => {
  await seedDemo(db, { today: TODAY });
  for (const { key } of USERS) {
    const user = await db.user.findUnique({ where: { email: seedUserEmail(key) } });
    const loaded = user && (await loadActor(db, user.id));
    if (loaded) actors.push(loaded);
  }
  const [first] = actors;
  if (!first) throw new Error("no account");
  actor = first;
  // The year before, a trainee on a « réseau », and an absence on each side of a month.
  const [a, b] = [await volunteer(), await volunteer()];
  const past = await makeMission(db, { type: "URGENCE", date: day("2025-12-31") });
  await join(past.id, a.id);
  const older = await makeMission(db, { type: "AUTRE", date: day("2025-03-01") });
  await join(older.id, a.id, { minutes: 45 });
  await join(older.id, b.id, { state: "ABSENT" });
  const net = await makeMission(db, { type: "RESEAU", date: day("2026-01-01") });
  await join(net.id, a.id, { role: "TRAINEE" });
  await join(net.id, b.id, { state: "ABSENT" });
}, 180_000);

describe("each figure and its list", () => {
  it("each figure equals its list, for every type, period, month and band", async () => {
    for (const periode of ARRIVAL_PERIODS) {
      for (const type of TYPES) {
        const q = { periode, type };
        const name = `${periode} ${String(type)}`;
        const f = await figures(q);
        for (const t of ["POSTE", "RESEAU", "URGENCE", "AUTRE"] as const) {
          expect(await missions("missions", { periode, type: t }), name).toHaveLength(f.cards[t]);
        }
        const all = await missions("missions", q);
        expect(all, name).toHaveLength(f.selected.missions);
        expect(sum(all.map((m) => m.minutes)), name).toBe(f.selected.minutes);
        const lines = sum(all.map((m) => m.people));
        expect(f.perMission, name).toEqual(all.length > 0 ? lines / all.length : null);
        for (const m of f.months) {
          const rows = await missions("missions", { ...q, mois: m.month });
          expect(rows, `${name} ${m.month}`).toHaveLength(m.missions);
          expect(rows.every((r) => r.date.toISOString().startsWith(m.month))).toBe(true);
        }
        const came = await people("personnes", q);
        expect(
          came.map((p) => p.ref),
          name,
        ).toEqual(f.people.map((p) => p.ref));
        for (const p of f.people) {
          const hers = await missions("missions", { ...q, personne: p.ref });
          expect(hers, `${name} ${p.ref}`).toHaveLength(p.tally.missions);
          expect(sum(hers.map((m) => m.minutes))).toBe(p.tally.minutes);
          expect(hers[0]?.date).toEqual(p.last);
        }
        for (const [i, band] of f.spread.entries()) {
          const rows = await people("personnes", { ...q, tranche: ACTIVITY_BANDS[i]?.param });
          expect(band.label).toBe(ACTIVITY_BANDS[i]?.label);
          expect(rows, `${name} ${band.label}`).toHaveLength(band.count);
        }
        const absences = await missions("absences", q);
        expect(sum(absences.map((m) => m.people)), name).toBe(f.absences);
        expect(await people("stagiaires", q), name).toHaveLength(f.trainees);
        expect(await people("sans-mission", q), name).toHaveLength(f.idle ?? -1);
      }
    }
    const f = await figures();
    // The seed really has something to count everywhere.
    expect(
      Math.min(...Object.values(f.cards), f.absences, f.trainees, f.idle ?? 0),
    ).toBeGreaterThan(0);
    expect(f.toConfirm).toBeGreaterThan(0);
  }, 120_000);

  it("the four types add up to the missions, the months too", async () => {
    for (const periode of ARRIVAL_PERIODS) {
      const f = await figures({ periode });
      expect(sum(Object.values(f.cards))).toBe(f.selected.missions);
      for (const type of TYPES) {
        const one = await figures({ periode, type });
        expect(one.cards).toEqual(f.cards);
        expect(sum(one.months.map((m) => m.missions))).toBe(one.selected.missions);
        expect(one.selected.missions).toBe(type ? f.cards[type] : f.selected.missions);
      }
    }
  });

  it("the hours of the ranking add up to the card", async () => {
    for (const type of TYPES) {
      const f = await figures({ type });
      expect(f.selected.minutes).toBeGreaterThan(0);
      expect(sum(f.people.map((p) => p.tally.minutes))).toBe(f.selected.minutes);
    }
  });

  it("the spread adds up to the active people", async () => {
    const active = await db.person.count({ where: { status: "ACTIVE", archivedAt: null } });
    for (const type of TYPES) {
      const f = await figures({ type });
      expect(sum(f.spread.map((b) => b.count))).toBe(active);
    }
  });

  it("figures of a person equal `personActivity` over 12 months", async () => {
    const f = await figures();
    expect(f.people.length).toBeGreaterThan(5);
    for (const p of f.people) {
      const { id } = await db.person.findUniqueOrThrow({ where: { ref: p.ref } });
      const own = await personActivity(db, actor, id, {}, TODAY);
      expect(own?.year, p.ref).toEqual(p.tally);
      expect(own?.last?.date, p.ref).toEqual(p.last);
    }
  });

  it("an unknown person, month or band opens an empty list, never a whole one", async () => {
    expect(await missions("missions", { personne: "P-99999" })).toEqual([]);
    expect(await missions("missions", { mois: "2019-01" })).toEqual([]);
    expect(await people("personnes", { tranche: "x" })).toEqual([]);
  });
});

describe("what counts", () => {
  it("a cancelled mission leaves every figure at once", async () => {
    const before = await figures();
    const p = await volunteer({ status: "PAUSED" });
    const m = await makeMission(db, { date: day("2026-11-03") });
    await join(m.id, p.id, { role: "TRAINEE" });
    await join(m.id, (await volunteer({ status: "PAUSED" })).id, { state: "ABSENT" });
    await join(m.id, (await volunteer({ status: "PAUSED" })).id, { state: "REGISTERED" });
    const during = await figures();
    expect(during).toMatchObject({
      cards: { POSTE: before.cards.POSTE + 1 },
      selected: { minutes: before.selected.minutes + 480 },
      absences: before.absences + 1,
      trainees: before.trainees + 1,
      toConfirm: before.toConfirm + 1,
    });
    await db.mission.update({
      where: { id: m.id },
      data: { cancelledAt: new Date(), cancelledById: "somebody", cancelReason: "Fictif" },
    });
    expect(await figures()).toEqual(before);
  });

  it("a mission partly confirmed counts for those present, and stays to confirm", async () => {
    await undone(async (tx) => {
      const before = await figures({ type: "AUTRE" }, tx);
      const m = await makeMission(tx, { type: "AUTRE", date: day("2026-11-05") });
      const [here, waiting] = [await volunteer({}, tx), await volunteer({}, tx)];
      await tx.missionAttendance.createMany({
        data: [
          { missionId: m.id, personId: here.id, state: "PRESENT" },
          { missionId: m.id, personId: waiting.id, state: "REGISTERED" },
        ],
      });
      const after = await figures({ type: "AUTRE" }, tx);
      expect(after.selected.missions).toBe(before.selected.missions + 1);
      expect(after.selected.minutes).toBe(before.selected.minutes + 480);
      expect(after.toConfirm).toBe(before.toConfirm + 1);
      const refs = after.people.map((p) => p.ref);
      expect(refs).toContain(here.ref);
      expect(refs).not.toContain(waiting.ref);
      expect((await missions("missions", { type: "AUTRE" }, tx))[0]).toEqual({
        id: m.id,
        type: "AUTRE",
        name: m.name,
        date: m.date,
        people: 1,
        minutes: 480,
      });
    });
  });

  it("a removed absence and an upcoming one do not count", async () => {
    await undone(async (tx) => {
      const before = await figures({}, tx);
      const p = await volunteer({}, tx);
      const removed = await makeMission(tx, { date: day("2026-11-03") });
      const tomorrow = await makeMission(tx, { date: day("2026-11-07") });
      await tx.missionAttendance.createMany({
        data: [
          {
            missionId: removed.id,
            personId: p.id,
            state: "ABSENT",
            removedAt: new Date(),
            removedById: "somebody",
          },
          { missionId: tomorrow.id, personId: p.id, state: "ABSENT" },
        ],
      });
      expect((await figures({}, tx)).absences).toBe(before.absences);
    });
  });

  it("absences give no name", async () => {
    const rows = await missions("absences");
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(["date", "id", "minutes", "name", "people", "type"]);
    }
  });
});

describe("who counts", () => {
  it("a person who left stays in the ranking, not in the average nor in Sans mission", async () => {
    await undone(async (tx) => {
      const p = await volunteer({}, tx);
      const m = await makeMission(tx, { date: day("2026-01-10") });
      await tx.missionAttendance.create({
        data: { missionId: m.id, personId: p.id, state: "PRESENT" },
      });
      const active = await figures({}, tx);
      expect((await people("sans-mission", {}, tx)).map((r) => r.ref)).toContain(p.ref);
      await tx.person.update({
        where: { id: p.id },
        data: { status: "LEFT", leftAt: day("2026-02-01"), leftReason: "MOVED" },
      });
      const left = await figures({}, tx);
      expect(left.selected).toEqual(active.selected);
      expect(left.people.find((r) => r.ref === p.ref)).toMatchObject({
        status: "LEFT",
        archived: false,
        tally: { missions: 1 },
      });
      expect(left.idle).toBe((active.idle ?? 0) - 1);
      const count = sum(active.spread.map((b) => b.count));
      expect(sum(left.spread.map((b) => b.count))).toBe(count - 1);
      expect(left.average).toBeCloseTo(((active.average ?? 0) * count - 1) / (count - 1), 10);
    });
  });

  it("paused, suspended and archived people are not in Sans mission", async () => {
    const before = await people("sans-mission");
    const others = [
      await volunteer({ status: "PAUSED" }),
      await volunteer({ status: "SUSPENDED" }),
      await volunteer({ archivedAt: new Date() }),
    ];
    const active = await volunteer();
    const refs = (await people("sans-mission")).map((p) => p.ref);
    expect(refs).toHaveLength(before.length + 1);
    expect(refs).toContain(active.ref);
    for (const p of others) expect(refs).not.toContain(p.ref);
  });

  it("no number before the first entry + 6 months, a number on that day", async () => {
    await undone(async (tx) => {
      await tx.mission.updateMany({ data: { createdAt: new Date("2026-06-29T10:00:00.000Z") } });
      const eve = await figures({}, tx, day("2026-12-28"));
      expect(eve).toMatchObject({
        since: day("2026-06-29"),
        idle: null,
        idleFrom: day("2026-12-29"),
      });
      expect(await list("sans-mission", {}, tx, day("2026-12-28"))).toEqual({
        kind: "people",
        rows: [],
        early: true,
      });
      expect(await list("sans-mission", {}, tx, day("2026-12-29"))).toMatchObject({ early: false });
      const onTheDay = await figures({}, tx, day("2026-12-29"));
      expect(onTheDay.idle).toBeGreaterThan(0);
      expect(await people("sans-mission", {}, tx, day("2026-12-29"))).toHaveLength(
        onTheDay.idle ?? -1,
      );
    });
  });

  it("without any mission, everything is empty", async () => {
    await undone(async (tx) => {
      await tx.missionAttendance.deleteMany();
      await tx.mission.deleteMany();
      expect(await figures({}, tx)).toMatchObject({
        since: null,
        idle: null,
        idleFrom: null,
        people: [],
        average: 0,
        topShare: null,
        perMission: null,
        absences: 0,
        trainees: 0,
        toConfirm: 0,
      });
    });
  });
});

describe("the ranking", () => {
  /** Four people alone in the database of missions: A 2 missions 2 h, B 1 of 9 h, C and D 1 of 1 h. */
  const alone = (run: (tx: DbOrTx, refs: Record<"a" | "b" | "c" | "d", string>) => Promise<void>) =>
    undone(async (tx) => {
      await tx.missionAttendance.deleteMany();
      const make = async (lastName: string) => volunteer({ firstName: "Test", lastName }, tx);
      const [d, c, b, a] = [await make("Dd"), await make("Çc"), await make("Bb"), await make("Zz")];
      const went = async (personId: string, date: string, minutes: number) => {
        const m = await makeMission(tx, { date: day(date) });
        await tx.missionAttendance.create({
          data: { missionId: m.id, personId, state: "PRESENT", minutes },
        });
      };
      await went(a.id, "2026-08-01", 60);
      await went(a.id, "2026-10-01", 60);
      await went(b.id, "2026-07-01", 540);
      await went(c.id, "2026-09-01", 60);
      await went(d.id, "2026-09-01", 60);
      await run(tx, { a: a.ref, b: b.ref, c: c.ref, d: d.ref });
    });

  it("equal counts keep a stable order", () =>
    alone(async (tx, { a, b, c, d }) => {
      const order = async (tri: ActivityQuery["tri"]) =>
        (await figures({ tri }, tx)).people.map((p) => p.ref);
      expect(await order("missions")).toEqual([a, b, c, d]);
      expect(await order("heures")).toEqual([b, a, c, d]);
      expect(await order("moins")).toEqual([b, c, d, a]);
    }));

  it("the share of the three most present needs four people", () =>
    alone(async (tx, { d }) => {
      expect((await figures({}, tx)).topShare).toBeCloseTo(4 / 5, 10);
      expect((await figures({ tri: "moins" }, tx)).topShare).toBeCloseTo(4 / 5, 10);
      await tx.missionAttendance.deleteMany({ where: { person: { ref: d } } });
      expect((await figures({}, tx)).topShare).toBeNull();
    }));

  it("says in words what each person of a list did", () =>
    alone(async (tx, { a, b, d }) => {
      expect(await list("missions", { personne: a }, tx)).toMatchObject({ person: "Test Zz" });
      expect(await list("missions", {}, tx)).toMatchObject({ person: null });
      const came = await people("personnes", {}, tx);
      expect(came[0]).toEqual({
        ref: a,
        name: "Test Zz",
        status: "ACTIVE",
        archived: false,
        detail: "2 missions, 2 h, dernière le 01/10/2026",
        types: "2 postes",
      });
      await tx.mission.updateMany({ where: { date: day("2026-08-01") }, data: { type: "RESEAU" } });
      const row = async (q: Partial<ActivityListQuery>) =>
        (await people("personnes", q, tx)).find((p) => p.ref === a)?.types;
      expect(await row({})).toBe("1 poste, 1 réseau");
      expect(await row({ tranche: "1-5" })).toBe("1 poste, 1 réseau");
      expect(await row({ type: "RESEAU" })).toBeNull();
      expect(came[1]).toMatchObject({
        ref: b,
        detail: "1 mission, 9 h, dernière le 01/07/2026",
      });
      const none = await people("personnes", { tranche: "aucune" }, tx);
      expect(none[0]).toMatchObject({ detail: "Aucune mission sur la période", types: null });
      const line = await tx.missionAttendance.findFirstOrThrow({
        where: { person: { ref: d } },
        include: { mission: true },
      });
      await tx.missionAttendance.update({ where: { id: line.id }, data: { role: "TRAINEE" } });
      expect(await people("stagiaires", {}, tx)).toEqual([
        expect.objectContaining({ ref: d, detail: `${line.mission.name}, le 01/09/2026` }),
      ]);
      const idle = await people("sans-mission", {}, tx);
      expect(idle.every((p) => p.detail === "Aucune mission notée")).toBe(true);
      await tx.mission.update({ where: { id: line.missionId }, data: { date: day("2026-02-03") } });
      expect((await people("sans-mission", {}, tx)).find((p) => p.ref === d)?.detail).toBe(
        "Dernière mission le 03/02/2026",
      );
    }));
});

describe("access", () => {
  it("same result for every account", async () => {
    const read = async (who: Actor) => {
      const q = { ...BASE, mois: null, personne: null, tranche: null };
      return [
        await activityFigures(db, who, BASE, TODAY),
        ...(await Promise.all(
          (["missions", "personnes", "sans-mission", "absences", "stagiaires"] as const).map(
            (voir) => activityList(db, who, { ...q, voir }, TODAY),
          ),
        )),
      ];
    };
    expect(actors.length).toBeGreaterThan(5);
    const expected = await read(actor);
    for (const who of actors) expect(await read(who), who.name).toEqual(expected);
  });

  it("reads no sensitive table, and nothing at all when the policy refuses", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    const views = ["missions", "personnes", "sans-mission", "absences", "stagiaires"] as const;
    const reads = [
      () => figures({}, counted),
      ...views.map((voir) => () => list(voir, {}, counted)),
    ];
    try {
      for (const read of reads) await read();
      expect(queries.length).toBeGreaterThan(5);
      expect(queries.join("\n")).not.toMatch(
        /person_sensitive|emergency_contacts|"documents"|"notes"|left_reason|left_comment/,
      );
      queries.length = 0;
      vi.mocked(authorize).mockImplementation((_actor, action) => {
        throw new ForbiddenError(action, "refus (test)");
      });
      for (const read of reads) {
        await expect(read()).rejects.toMatchObject({ action: "mission.manage" });
      }
      expect(queries).toEqual([]);
    } finally {
      vi.mocked(authorize).mockReset();
      await counted.$disconnect();
    }
  });
});
