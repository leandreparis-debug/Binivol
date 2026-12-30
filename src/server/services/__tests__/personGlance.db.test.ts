import { beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import { createDb, type DbOrTx } from "@/server/db";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { countingSince, personActivity } from "@/server/services/missionActivity";
import { personGlance } from "@/server/services/personGlance";
import { openFollowUp, personFollowUp } from "@/server/services/personProfile";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedDemo } from "../../../../prisma/seed/index";

/** What the first tab says of one person, on the reference list of the seed. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
let actor: Actor;
const ids = new Map<string, string>();

beforeAll(async () => {
  await seedDemo(db, { today: TODAY });
  const loaded = await loadActor(db, (await makeUser(db)).id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
  for (const r of await db.referenceItem.findMany()) ids.set(r.code, r.id);
}, 180_000);

const ref = (code: string) => {
  const id = ids.get(code);
  if (!id) throw new Error(code);
  return id;
};
const volunteer = (data: Partial<Prisma.PersonUncheckedCreateInput> = {}) =>
  makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    email: "anne@exemple.test",
    entryDate: day("2022-09-05"),
    ...data,
  });
const record = (
  personId: string,
  code: string,
  data: Partial<Prisma.TrainingRecordUncheckedCreateInput> = {},
) =>
  db.trainingRecord.create({
    data: {
      personId,
      referenceId: ref(code),
      result: "PASSED",
      date: day("2026-03-02"),
      ...data,
    },
  });
const factsOf = async (personId: string) => {
  const facts = await loadPersonFacts(db, personId, TODAY);
  if (!facts) throw new Error("facts");
  return facts;
};
const glance = async (personId: string, on: DbOrTx = db) =>
  personGlance(on, actor, personId, await factsOf(personId), TODAY);
const names = (items: Awaited<ReturnType<typeof glance>>["items"]) =>
  items.map((i) => `${i.kind} ${i.kind === "VALIDATE" ? i.line.code : i.code}`);

describe("personGlance", () => {
  it("one line per training, what she can do, her modules and her next point", async () => {
    const p = await volunteer();
    await record(p.id, "PSE", { date: day("2024-02-01"), expiresAt: day("2025-12-31") });
    await record(p.id, "PSC");
    await record(p.id, "CRB");
    await record(p.id, "TCAU", { result: "REGISTERED", date: day("2026-11-20") });
    await db.appointment.create({
      data: { personId: p.id, referenceId: ref("CH_RESEAUX"), startDate: day("2025-01-10") },
    });
    await db.appointment.create({
      data: {
        personId: p.id,
        referenceId: ref("CI"),
        startDate: day("2024-01-10"),
        endDate: day("2025-01-10"),
      },
    });
    const point = await db.followUp.create({
      data: { personId: p.id, kind: "ANNUAL", scheduledAt: day("2027-01-12") },
    });
    // Named like in the directory: no raw code.
    await record(p.id, "F_CI");

    const seen = await glance(p.id);
    // The seed holds CH_RESEAUX as inactive; this person has no phone nor birth date.
    expect(names(seen.items)).toEqual([
      "ALERT INACTIVE_REFERENCE",
      "REGISTER PSE",
      "REGISTER GQS",
      "REGISTER TCAS",
      "ALERT PROFILE_INCOMPLETE",
      "VALIDATE TCAU",
    ]);
    expect(seen.canDo).toEqual([
      "Formation chef d'intervention",
      "CRB",
      "PSC",
      "Chauffeur réseaux",
    ]);
    expect(seen.core.map((m) => `${m.code} ${m.state}`)).toEqual([
      "CRB HELD",
      "GQS MISSING",
      "TCAU PLANNED",
      "TCAS MISSING",
    ]);
    expect(seen.followUp).toEqual({ id: point.id, kind: "ANNUAL", date: day("2027-01-12") });
  });

  it("a candidate is not asked for the core modules", async () => {
    const p = await makePerson(db, { status: "CANDIDATE", email: "lea@exemple.test" });
    const seen = await glance(p.id);
    expect(seen.items.filter((i) => i.kind !== "ALERT")).toEqual([]);
    expect(seen.core.every((m) => m.state === "MISSING")).toBe(true);
    expect(seen.followUp).toBeNull();
  });

  it("a suspended person keeps the alert of her expired training", async () => {
    const p = await volunteer({ status: "SUSPENDED" });
    await record(p.id, "PSE", { date: day("2024-02-01"), expiresAt: day("2025-12-31") });
    expect(names((await glance(p.id)).items)).toContain("ALERT TRAINING_EXPIRED");
  });

  it("a registration left on a cancelled date hides no expired training", async () => {
    const p = await volunteer();
    await record(p.id, "PSE", { date: day("2024-02-01"), expiresAt: day("2025-12-31") });
    const session = await db.trainingSession.create({
      data: { referenceId: ref("PSE"), startDate: day("2026-11-20") },
    });
    // As the old version left it: the date is cancelled, the line is not.
    await record(p.id, "PSE", {
      result: "REGISTERED",
      date: day("2026-11-20"),
      sessionId: session.id,
    });
    const codes = async () =>
      (await alertsFor(db, actor, { day: TODAY, personIds: [p.id], scope: "all" })).map(
        (a) => a.code,
      );
    expect(await codes()).not.toContain("TRAINING_EXPIRED");
    await db.trainingSession.update({
      where: { id: session.id },
      data: { cancelledAt: day("2026-11-05") },
    });
    expect(await codes()).toContain("TRAINING_EXPIRED");
  });

  it("« À inscrire » of one person is her part of the whole list", async () => {
    const p = await volunteer();
    await record(p.id, "PSE", { date: day("2024-02-01"), expiresAt: day("2025-12-31") });
    const all = await loadTrainingNeeds(db, actor, TODAY);
    const hers = await loadTrainingNeeds(db, actor, TODAY, [p.id]);
    expect(hers).toHaveLength(1);
    expect(hers).toEqual(
      all.flatMap((g) => {
        const people = g.people.filter((x) => x.personId === p.id);
        return people.length > 0 ? [{ ...g, people }] : [];
      }),
    );
  });

  it("a fixed number of queries per tab, no sensitive value", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const empty = await volunteer();
      const [busy] = await db.trainingRecord.groupBy({
        by: ["personId"],
        where: { person: { status: "ACTIVE", archivedAt: null } },
        orderBy: { _count: { personId: "desc" } },
        take: 1,
      });
      const busyId = busy?.personId ?? "";
      // A record and an open point, so that every relation is read from the start.
      await record(busyId, "PSC");
      await db.followUp.create({
        data: { personId: busyId, kind: "ANNUAL", scheduledAt: day("2027-02-01") },
      });
      const count = async (personId: string, tab: (id: string) => Promise<unknown>) => {
        queries.length = 0;
        await tab(personId);
        return queries.length;
      };
      const first = (id: string) => glance(id, counted);
      const activity = async (id: string) => {
        const facts = await factsOf(id);
        await personActivity(counted, actor, id, { limit: 10 }, TODAY);
        await countingSince(counted, actor);
        await personFollowUp(counted, actor, id, facts);
        await openFollowUp(counted, actor, id, facts);
      };
      for (const tab of [first, activity]) {
        // Relations of a missing row are not read: the empty person may cost less, never more.
        const most = await count(busyId, tab);
        expect(await count(empty.id, tab)).toBeLessThanOrEqual(most);
        for (let i = 0; i < 10; i++) {
          await record(busyId, "PSC", { date: day(`2025-03-${String(i + 10)}`) });
          await db.followUp.create({
            data: {
              personId: busyId,
              kind: "ANNUAL",
              scheduledAt: day(`2027-03-${String(i + 10)}`),
            },
          });
        }
        expect(await count(busyId, tab)).toBe(most);
        // 34, plus the trainees, read once for the alerts and once for the page,
        // 7 for what a trainee misses before the PSE, and 1 for the trainings that
        // may be held through another one.
        expect(most).toBeLessThanOrEqual(44);
        expect(queries.join("\n")).not.toMatch(/emergency_contacts|"notes"/);
      }
    } finally {
      await counted.$disconnect();
    }
  });
});
