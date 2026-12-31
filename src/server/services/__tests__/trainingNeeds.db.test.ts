import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedBase, seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { openTraineeIds, traineeBoard } from "@/server/services/trainees";
import {
  makeMission,
  makePerson,
  makeReference,
  makeTrack,
  makeUser,
  testNivol,
} from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");

async function actorOf(userId: string): Promise<Actor> {
  const actor = await loadActor(db, userId);
  if (!actor) throw new Error("actor");
  return actor;
}

describe("loadTrainingNeeds", () => {
  let actor: Actor;
  let pse: { id: string };

  beforeEach(async () => {
    await resetDatabase(db);
    // An active account without function: equal rights.
    actor = await actorOf((await makeUser(db)).id);
    pse = await makeReference(db, { code: "PSE", label: "Premiers secours", sortOrder: 2 });
  });

  const wish = (personId: string, extra: object = {}) =>
    db.trainingWish.create({ data: { personId, referenceId: pse.id, ...extra } });

  it("an expired training and a request: one line, two reasons, directory fields only", async () => {
    const p = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      firstName: "Alix",
      lastName: "Naissance",
      usageName: "Exemple",
      email: "alix@exemple.test",
      phone: "0600000000",
    });
    await db.trainingRecord.create({
      data: {
        personId: p.id,
        referenceId: pse.id,
        result: "PASSED",
        date: d("2024-01-10"),
        expiresAt: d("2025-12-31"),
      },
    });
    const w = await wish(p.id, { priority: 1, comment: "Le samedi" });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([
      {
        referenceId: pse.id,
        code: "PSE",
        label: "Premiers secours",
        people: [
          {
            personId: p.id,
            referenceId: pse.id,
            wishId: w.id,
            ref: p.ref,
            name: "Alix Exemple",
            reasons: [
              { kind: "WISH", at: w.createdAt, priority: 1, comment: "Le samedi" },
              { kind: "EXPIRED", at: d("2025-12-31") },
            ],
          },
        ],
      },
    ]);
  });

  it("sorts by the name in use, accents and capitals set aside", async () => {
    for (const [lastName, usageName] of [
      ["Aubin", "Zola"],
      ["Zimmer", "Émeri"],
      ["dupont", null],
      ["Faure", null],
    ] as const) {
      const p = await makePerson(db, {
        status: "ACTIVE",
        nivol: testNivol(),
        firstName: "Alix",
        lastName,
        usageName,
      });
      // Same day, same priority: only the name is left to tell them apart.
      await wish(p.id, { createdAt: d("2026-10-01") });
    }
    const [group] = await loadTrainingNeeds(db, actor, day);
    expect(group?.people.map((p) => p.name)).toEqual([
      "Alix dupont",
      "Alix Émeri",
      "Alix Faure",
      "Alix Zola",
    ]);
  });

  it("reads the date from the session and its cancellation", async () => {
    const at = new Date("2026-10-01T09:00:00.000Z");
    const cancelled = await db.trainingSession.create({
      data: { referenceId: pse.id, startDate: d("2026-11-20"), cancelledAt: at },
    });
    const live = await db.trainingSession.create({
      data: { referenceId: pse.id, startDate: d("2026-12-05") },
    });
    const [withDate, left, planned] = [
      await makePerson(db, { status: "ACTIVE", nivol: testNivol(), lastName: "Aaa" }),
      await makePerson(db, { status: "CANDIDATE", lastName: "Bbb" }),
      await makePerson(db, { status: "ACTIVE", nivol: testNivol(), lastName: "Ccc" }),
    ];
    const line = (personId: string, sessionId: string, cancelledAt: Date | null) =>
      db.trainingRecord.create({
        data: { personId, sessionId, cancelledAt, referenceId: pse.id, result: "REGISTERED" },
      });
    await line(withDate.id, cancelled.id, at);
    await line(left.id, cancelled.id, null);
    await line(planned.id, live.id, null);
    await wish(planned.id, { status: "SCHEDULED", sessionId: live.id });
    const [group, ...others] = await loadTrainingNeeds(db, actor, day);
    expect(others).toEqual([]);
    expect(group?.people.map((p) => [p.personId, p.reasons])).toEqual([
      [withDate.id, [{ kind: "DATE_CANCELLED", at: d("2026-11-20") }]],
      [left.id, [{ kind: "DATE_CANCELLED", at: d("2026-11-20") }]],
    ]);
  });

  it("leaves out archived people, those who left and withdrawn requests", async () => {
    const archived = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      archivedAt: new Date(),
    });
    const gone = await makePerson(db, {
      status: "LEFT",
      nivol: testNivol(),
      leftAt: d("2026-06-30"),
    });
    const present = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await wish(archived.id);
    await wish(gone.id);
    await wish(present.id, { status: "CANCELLED" });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([]);
  });

  it("groups follow the reference list, people of equal rank their name", async () => {
    // Same rank and label as another item: the code decides.
    const tcas = await makeReference(db, {
      code: "TCAS",
      label: "Module du tronc commun",
      sortOrder: 1,
    });
    const crb = await makeReference(db, { code: "CRB", label: "Autre module", sortOrder: 1 });
    const createdAt = new Date("2026-05-01T10:00:00.000Z");
    for (const lastName of ["Zeta", "Alpha", "Mu"]) {
      const p = await makePerson(db, {
        status: "ACTIVE",
        nivol: testNivol(),
        firstName: "Eden",
        lastName,
      });
      for (const item of [pse, tcas, crb]) {
        await db.trainingWish.create({ data: { personId: p.id, referenceId: item.id, createdAt } });
      }
    }
    const groups = await loadTrainingNeeds(db, actor, day);
    expect(groups.map((g) => [g.code, g.label])).toEqual([
      ["CRB", "Autre module"],
      ["TCAS", "Module du tronc commun"],
      ["PSE", "Premiers secours"],
    ]);
    for (const g of groups) {
      expect(g.people.map((p) => p.name)).toEqual(["Eden Alpha", "Eden Mu", "Eden Zeta"]);
    }
  });

  it("uses the alert delay of the unit", async () => {
    const p = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await db.trainingRecord.create({
      data: {
        personId: p.id,
        referenceId: pse.id,
        result: "PASSED",
        date: d("2024-01-10"),
        expiresAt: d("2026-12-31"),
      },
    });
    expect(await loadTrainingNeeds(db, actor, day)).toHaveLength(1);
    await db.setting.upsert({
      where: { key: "ALERT_DAYS_BEFORE_EXPIRY" },
      create: { key: "ALERT_DAYS_BEFORE_EXPIRY", value: 10 },
      update: { value: 10 },
    });
    expect(await loadTrainingNeeds(db, actor, day)).toEqual([]);
  });
});

describe("the trainees in « À inscrire »", () => {
  let actor: Actor;
  const ref = (code: string) => `seed_ref_${code.toLowerCase()}`;

  beforeEach(async () => {
    await resetDatabase(db);
    await seedBase(db);
    actor = await actorOf((await makeUser(db)).id);
  });

  const record = (personId: string, code: string, extra: object = {}) =>
    db.trainingRecord.create({
      data: { personId, referenceId: ref(code), result: "PASSED", date: d("2026-05-04"), ...extra },
    });
  const wish = (personId: string, code: string) =>
    db.trainingWish.create({ data: { personId, referenceId: ref(code) } });
  /** Holds these modules. */
  async function trainee(modules: string[], track: object = {}) {
    const { id } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    for (const code of modules) await record(id, code);
    await makeTrack(db, { personId: id, startedOn: d("2026-05-01"), ...track });
    return id;
  }
  const ALL = ["CRB", "GQS", "TCAU", "TCAS"];
  async function ready() {
    const id = await trainee(ALL, { gearDoneOn: d("2026-06-01") });
    const mission = await makeMission(db);
    await db.missionAttendance.create({
      data: { missionId: mission.id, personId: id, state: "PRESENT", role: "TRAINEE" },
    });
    return id;
  }
  /** « TCAS: WISH CORE_MODULE ». */
  const told = async () =>
    (await loadTrainingNeeds(db, actor, day)).flatMap((g) =>
      g.people.map((p) => `${g.code}: ${p.reasons.map((r) => r.kind).join(" ")}`),
    );

  it("a wish and a missing module give one line, the GQS included", async () => {
    const id = await trainee(["CRB", "TCAU"]);
    await wish(id, "TCAS");
    expect((await told()).sort()).toEqual(["GQS: CORE_MODULE", "TCAS: WISH CORE_MODULE"]);
  });

  it("nobody else waits for a module", async () => {
    await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await trainee([], { endedOn: d("2026-07-01"), endReason: "NOT_AIMING" });
    expect(await told()).toEqual([]);
  });

  it("a ready trainee waits for the PSE, a registered one leaves the list", async () => {
    const id = await ready();
    expect(await told()).toEqual(["PSE: PSE_READY"]);
    await wish(id, "PSE");
    expect(await told()).toEqual(["PSE: WISH PSE_READY"]);
    await record(id, "PSE", { result: "REGISTERED", date: d("2026-12-01") });
    expect(await told()).toEqual([]);
  });

  it("a request for the PSE says what is missing, for a trainee and for a candidate", async () => {
    const id = await trainee(ALL);
    const candidate = await makePerson(db);
    const other = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    for (const personId of [id, candidate.id, other.id, await ready()]) await wish(personId, "PSE");
    const [group] = await loadTrainingNeeds(db, actor, day);
    const blocked = new Map(group?.people.map((p) => [p.personId, p.blocked?.map((m) => m.kind)]));
    expect(blocked.get(id)).toEqual(["GEAR", "POST"]);
    expect(blocked.get(candidate.id)).toEqual(["NIVOL"]);
    expect(blocked.get(other.id)).toBeUndefined();
    expect([...blocked.values()].filter(Boolean)).toHaveLength(2);
  });
});

describe("on the demo data", () => {
  const actors: Actor[] = [];

  beforeAll(async () => {
    await resetDatabase(db);
    await seedDemo(db, { today: day });
    for (const key of ["topaze", "action", "sans-fonction"]) {
      const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
      actors.push(await actorOf(user.id));
    }
  }, 180_000);

  const who = (i: number) => {
    const actor = actors[i];
    if (!actor) throw new Error(String(i));
    return actor;
  };

  it("everybody sees the same list, and looking at it writes nothing", async () => {
    const wishes = () => db.trainingWish.findMany({ orderBy: { id: "asc" } });
    const records = () => db.trainingRecord.findMany({ orderBy: { id: "asc" } });
    const before = [await wishes(), await records(), await db.auditLog.count()];
    const reference = await loadTrainingNeeds(db, who(0), day);
    expect(reference.length).toBeGreaterThan(0);
    for (const actor of actors) {
      expect(await loadTrainingNeeds(db, actor, day)).toEqual(reference);
    }
    expect([await wishes(), await records(), await db.auditLog.count()]).toEqual(before);
  });

  it("the same people as the list of the trainees, module by module", async () => {
    const { rows } = await traineeBoard(db, who(0), {}, day);
    const groups = await loadTrainingNeeds(db, who(0), day);
    const listed = (kind: string) =>
      groups
        .flatMap((g) =>
          g.people.flatMap((p) =>
            p.reasons.some((r) => r.kind === kind) ? [`${g.code} ${p.ref}`] : [],
          ),
        )
        .sort();
    expect(listed("CORE_MODULE").length).toBeGreaterThan(0);
    expect(listed("CORE_MODULE")).toEqual(
      rows
        .flatMap((r) =>
          r.steps.modules.flatMap((m) =>
            m.state !== "DONE" && m.state !== "PLANNED" ? [`${m.code} ${r.ref}`] : [],
          ),
        )
        .sort(),
    );
    expect(listed("PSE_READY")).toEqual(
      rows.filter((r) => r.steps.next === "PSE").map((r) => `PSE ${r.ref}`),
    );
    expect(listed("PSE_READY")).toHaveLength(1);
  });

  it("the module TCAS keeps its name", async () => {
    const item = await db.referenceItem.findUniqueOrThrow({ where: { code: "TCAS" } });
    expect(item.label).toBe("Module du tronc commun");
  });

  it("the GQS in the setting moves the alerts of everybody, and no figure", async () => {
    const trainees = await openTraineeIds(db, undefined, day);
    expect(trainees.size).toBe(6);
    const key = "CORE_TRAINING_CODES";
    const read = async () => {
      const alerts = await alertsFor(db, who(0), { day, scope: "all" });
      const gqs = alerts.filter((a) => a.code === "CORE_INCOMPLETE" && a.message.includes("GQS"));
      const isTrainee = (a: (typeof alerts)[number]) => trainees.has(a.personId ?? "");
      return {
        others: alerts.filter((a) => a.code !== "CORE_INCOMPLETE"),
        gqs: gqs.length,
        trainees: gqs.filter(isTrainee).length,
        core: alerts.filter((a) => a.code === "CORE_INCOMPLETE").length,
        figures: await dlusDashboard(db, who(1), { day }),
      };
    };
    expect((await db.setting.findUniqueOrThrow({ where: { key } })).value).toContain("GQS");
    const withGqs = await read();
    await db.setting.update({ where: { key }, data: { value: ["CRB", "TCAU", "TCAS"] } });
    // One has none and already lacks another module; the one registered for it is not told (ADR-103).
    expect(await read()).toEqual({ ...withGqs, gqs: 0, trainees: 0 });
    expect(withGqs.trainees).toBe(1);
    expect(withGqs.gqs).toBeGreaterThan(20);
    expect(withGqs.core).toBe(42);
  });
});
