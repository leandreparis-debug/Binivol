import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { Profile } from "@/generated/prisma/enums";
import { statusChangeSchema } from "@/lib/personForms";
import { addDaysIso, isoDay } from "@/lib/todos";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { automationSettings } from "@/server/automationSettings";
import { createDb, type Db } from "@/server/db";
import { dossierSignedDays } from "@/server/dossier/signing";
import { dossiersToCountersign } from "@/server/dossier/store";
import type { Actor } from "@/server/policy/types";
import { alertsFor, parseAlertFilters } from "@/server/services/alerts";
import { candidacyBoard, changeStage, planCandidacyReminder } from "@/server/services/candidacies";
import { completeFollowUp, followUpBoard, planFollowUp } from "@/server/services/followUps";
import { cancelMission, listMissions, saveAttendance } from "@/server/services/missions";
import { changePersonStatus } from "@/server/services/personWrites";
import { candidateSteps, comingUp, todayCorrections, todayLines } from "@/server/services/today";
import {
  archiveTodo,
  createTodo,
  myTodoLists,
  setTodoCompleted,
  updateTodo,
} from "@/server/services/todos";
import { setGear, stopTrack, traineeBoard } from "@/server/services/trainees";
import {
  moveRegistration,
  pendingResults,
  trainingDates,
  validateTraining,
} from "@/server/services/trainingDates";
import type { CorrectionGroup, LineKind, TodayLine } from "@/server/today";
import { missingNames } from "@/server/trainees";
import {
  makeMission,
  makePerson,
  makeReference,
  makeTrack,
  makeUser,
  testNivol,
} from "@/test/db/factories";
import { formerAlerts, peopleWithoutB3 } from "@/test/db/formerLists";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** A Thursday: Sunday is the 8th. */
const day = d("2026-11-05");
const plus = (days: number) => d(addDaysIso("2026-11-05", days));
const SUNDAY = "2026-11-08";
const KEYS = USERS.map((u) => u.key);
const NO_FUNCTION = "sans-fonction";
const actors = new Map<string, Actor>();

function who(key: string): Actor {
  const actor = actors.get(key);
  if (!actor) throw new Error(key);
  return actor;
}
const deactivate = (...profiles: Profile[]) =>
  db.user.updateMany({
    where: { profiles: { some: { profile: { in: profiles } } } },
    data: { active: false },
  });
/** Nobody holds a function: everything belongs to everybody. */
const nobodyFollows = () =>
  db.user.updateMany({ where: { profiles: { some: {} } }, data: { active: false } });

const NO_FILTER = parseAlertFilters({});
const linesOf = async (actor: Actor, on = day) => (await todayLines(db, actor, on)).lines;
const keys = (lines: TodayLine[], kind?: LineKind) =>
  lines.filter((l) => !kind || l.kind === kind).map((l) => l.key);
const rows = (groups: CorrectionGroup[]) => groups.flatMap((g) => g.rows);
const volunteer = (data: Parameters<typeof makePerson>[1] = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...data });
/** Every core module passed. */
async function passCore(personId: string) {
  const { coreTrainingCodes } = await automationSettings(db);
  for (const code of coreTrainingCodes) {
    const { id: referenceId } = await db.referenceItem.findUniqueOrThrow({ where: { code } });
    await db.trainingRecord.create({
      data: { personId, referenceId, result: "PASSED", date: plus(-40) },
    });
  }
}
async function dropMissions(ids: string[]) {
  await db.missionAttendance.deleteMany({ where: { missionId: { in: ids } } });
  await db.mission.deleteMany({ where: { id: { in: ids } } });
}
const factKey = (a: { personId: string | null; code: string; referenceId: string | null }) =>
  `${a.code}|${a.personId ?? ""}|${a.referenceId ?? ""}`;

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of KEYS) {
    const row = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, row.id);
    if (!actor) throw new Error(key);
    actors.set(key, actor);
  }
}, 180_000);

afterEach(async () => {
  await db.user.updateMany({
    where: { id: { in: [...actors.values()].map((a) => a.userId) } },
    data: { active: true },
  });
});

describe("one fact, once, for each account", () => {
  // Later days: more dates are past, more trainings expired, more points late.
  const DAYS = [0, 3, 40, 400].map(plus);

  it.each(KEYS)(
    "%s: every alert for me is told by a line or is a correction",
    async (key) => {
      const actor = who(key);
      for (const on of DAYS) {
        const lines = await linesOf(actor, on);
        const { groups, mine, shown } = await todayCorrections(db, actor, lines, NO_FILTER, on);
        const corrected = new Set(rows(groups).map((r) => r.key));
        const told = new Set(lines.flatMap((l) => l.tells.map(factKey)));
        const alerts = await alertsFor(db, actor, { day: on, scope: "mine" });
        const trainees = new Map(
          (await traineeBoard(db, actor, {}, on)).rows.map((r) => [r.personId, r]),
        );
        for (const alert of alerts) {
          const fact = factKey(alert);
          if (told.has(fact) || corrected.has(fact)) continue;
          // The only alerts replaced by something else: the core modules of a trainee.
          const modules = trainees.get(alert.personId ?? "")?.steps.modules ?? [];
          expect(modules.length, fact).toBeGreaterThan(0);
          const row = rows(groups).find((r) => r.key === `TRAINEE|${alert.personId ?? ""}`);
          const named = (m: (typeof modules)[number]) =>
            row?.message.includes(missingNames([{ kind: "MODULE", ...m }])[0] ?? "?") ?? false;
          if (alert.code !== "CORE_INCOMPLETE") {
            expect(["TRAINING_EXPIRED", "TRAINING_EXPIRING"], fact).toContain(alert.code);
            const expired = modules.find((m) => m.referenceId === alert.referenceId);
            expect(expired !== undefined && named(expired), fact).toBe(true);
            continue;
          }
          for (const m of modules.filter((x) => x.state !== "DONE" && !named(x))) {
            const result = factKey({
              personId: alert.personId,
              code: "RESULT_PENDING",
              referenceId: m.referenceId,
            });
            const settled =
              (m.on !== null && m.on.getTime() >= on.getTime()) ||
              told.has(result) ||
              corrected.has(result);
            expect(settled, `${fact} ${m.code}`).toBe(true);
          }
        }
        // Nothing more than my alerts, my trainees apart.
        const facts = new Set(alerts.map(factKey));
        for (const row of rows(groups).filter((r) => r.code !== "TRAINEE"))
          expect(facts.has(row.key), row.key).toBe(true);
        expect([mine, shown]).toEqual([corrected.size, corrected.size]);
      }
    },
    60_000,
  );

  it.each(KEYS)(
    "%s: no fact twice",
    async (key) => {
      for (const on of DAYS) {
        const lines = await linesOf(who(key), on);
        const { groups } = await todayCorrections(db, who(key), lines, NO_FILTER, on);
        const all = [...lines.map((l) => l.key), ...rows(groups).map((r) => r.key)];
        expect(new Set(all).size).toBe(all.length);
        const told = new Set(lines.flatMap((l) => l.tells.map(factKey)));
        expect(rows(groups).filter((r) => told.has(r.key))).toEqual([]);
        // A row about the modules; one about another step says nothing of them.
        const trainees = rows(groups).filter(
          (r) => r.code === "TRAINEE" && r.action.label === "Inscrire",
        );
        const core = rows(groups).filter((r) => r.code === "CORE_INCOMPLETE");
        expect(trainees.filter((t) => core.some((c) => c.personId === t.personId))).toEqual([]);
      }
    },
    60_000,
  );

  it("the counters are the lines of each group", async () => {
    await nobodyFollows();
    const { lines, counts } = await todayLines(db, who(NO_FUNCTION), day);
    for (const group of ["overdue", "today", "week"] as const)
      expect(counts[group]).toBe(lines.filter((l) => l.group === group).length);
    // Counted apart, on the demo data.
    const late = { lt: day };
    const [points, reminders, pauses, todos] = await Promise.all([
      db.person.count({
        where: {
          archivedAt: null,
          status: { in: ["ACTIVE", "PAUSED"] },
          followUps: { some: { doneAt: null, cancelledAt: null, scheduledAt: late } },
        },
      }),
      db.candidacy.count({
        where: { closedAt: null, followUpAt: late, person: { archivedAt: null } },
      }),
      db.person.count({ where: { archivedAt: null, status: "PAUSED", pauseUntil: late } }),
      db.todo.count({
        where: {
          archivedAt: null,
          completedAt: null,
          dueDate: late,
          assignees: { some: { userId: who(NO_FUNCTION).userId, removedAt: null } },
        },
      }),
    ]);
    const kinds = (kind: LineKind) =>
      lines.filter((l) => l.kind === kind && l.group === "overdue").length;
    // Without a late reminder, on top: the candidate idle for 8 days, and the signed dossier.
    const toCountersign = lines.filter((l) => l.action.label === "Contresigner").length;
    expect(toCountersign).toBe((await dossiersToCountersign(db)).length);
    expect([kinds("POINT"), kinds("ARRIVAL"), kinds("PAUSE"), kinds("TODO")]).toEqual([
      points,
      reminders + 1 + toCountersign,
      pauses,
      todos,
    ]);
    expect([points, pauses]).toEqual([1, 2]);
    expect(lines.filter((l) => l.kind === "POINT").map((l) => l.group)).toEqual([
      "overdue",
      "today",
      "week",
    ]);
  });

  it("the candidate idle for 8 days says since when", async () => {
    const line = (await linesOf(who("diamant"))).find((l) => l.reason.startsWith("Rien depuis"));
    expect(line).toMatchObject({
      kind: "ARRIVAL",
      day: "2026-11-04",
      reason: "Rien depuis le 28 octobre",
    });
  });
});

describe("an arrival to finish", () => {
  /** What each account sees of her arrival: her line, or a correction. */
  const seenBy = async (personId: string, everybody = false) =>
    Object.fromEntries(
      await Promise.all(
        KEYS.map(async (key) => {
          const lines = await linesOf(who(key));
          const filters = parseAlertFilters(everybody ? { pour: "tous" } : {});
          const { groups } = await todayCorrections(db, who(key), lines, filters, day);
          const told = [
            ...(everybody ? [] : lines.filter((l) => l.key === `arrival:${personId}`)),
            ...rows(groups).filter(
              (r) =>
                r.personId === personId &&
                (r.code === "TRAINEE" || r.code === "CANDIDACY_FOLLOW_UP_LATE"),
            ),
          ];
          return [key, told.map((t) => ("kind" in t ? t.kind : t.code))] as const;
        }),
      ),
    );

  it.each([
    ["a reminder to come", plus(20), 0],
    ["a reminder today", day, 1],
    ["a late reminder", plus(-3), 1],
  ])("%s: one line or one correction, never two", async (_, followUpAt, listed) => {
    const p = await volunteer();
    await makeTrack(db, { personId: p.id, startedOn: plus(-30), gearPlannedOn: plus(20) });
    await passCore(p.id);
    await db.candidacy.create({
      data: { personId: p.id, stage: "MEETING", followUpAt, ownerId: who("diamant").userId },
    });
    const mine = await seenBy(p.id);
    expect(Object.values(mine).every((told) => told.length <= 1)).toBe(true);
    // Her owner has the line as soon as it has a day; before, those who follow the trainees.
    expect(mine.diamant).toEqual(listed ? ["ARRIVAL"] : ["TRAINEE"]);
    expect(mine.format).toEqual(["TRAINEE"]);
    const all = await seenBy(p.id, true);
    expect(Object.values(all).every((told) => told.length === 1)).toBe(true);
  });
});

describe("what is mine", () => {
  it("an account without a function sees its tasks, what it is in charge of, and what nobody follows", async () => {
    const actor = who(NO_FUNCTION);
    expect((await linesOf(actor)).filter((l) => l.kind !== "TODO")).toEqual([]);
    expect((await todayCorrections(db, actor, [], NO_FILTER, day)).mine).toBe(0);
    await deactivate("DIAMANT", "TOPAZE");
    const kinds = new Set((await linesOf(actor)).map((l) => l.kind));
    expect(kinds).toContain("POINT");
    expect(kinds).toContain("ARRIVAL");
    expect(kinds).toContain("PAUSE");
    // The trainings are still followed.
    expect(kinds).not.toContain("RESULT");
  });

  it("without TOPAZE and DIAMANT, integration goes to everybody", async () => {
    const about = (lines: TodayLine[]) =>
      lines.filter((l) => ["POINT", "ARRIVAL", "PAUSE"].includes(l.kind)).map((l) => l.key);
    const everything = about(await linesOf(who("topaze")));
    expect(everything.length).toBeGreaterThan(4);
    expect(about(await linesOf(who("laser")))).toEqual([]);
    await deactivate("DIAMANT", "TOPAZE");
    for (const key of ["action", "laser", "format", "format-gp", NO_FUNCTION])
      expect(about(await linesOf(who(key))), key).toEqual(everything);
  });

  it("a trainee is followed for her training or her integration: nobody else when FORMAT is there", async () => {
    // Outside DIAMANT's scope: only TOPAZE follows her integration.
    const [dated, undated] = await Promise.all([volunteer(), volunteer()]);
    await makeTrack(db, { personId: dated.id, startedOn: plus(-30), gearPlannedOn: day });
    await makeTrack(db, { personId: undated.id, startedOn: plus(-30) });
    const told = async (key: string) => {
      const lines = await linesOf(who(key));
      const { groups } = await todayCorrections(db, who(key), lines, NO_FILTER, day);
      return [
        ...keys(lines).filter((k) => k === `gear:${dated.id}`),
        ...rows(groups).filter((r) => r.key === `TRAINEE|${undated.id}`),
      ].length;
    };
    const receivers = async () => {
      const counts = await Promise.all(KEYS.map(async (key) => [key, await told(key)] as const));
      return counts.filter(([, n]) => n > 0);
    };
    await deactivate("TOPAZE");
    const format = KEYS.filter((key) => who(key).profiles.has("FORMAT"));
    // The accounts deactivated here still have their own functions.
    const active = (await receivers()).filter(([key]) => !who(key).profiles.has("TOPAZE"));
    expect(active).toEqual(format.map((key) => [key, 2]));
    // Nobody follows either: everybody.
    await nobodyFollows();
    expect((await receivers()).map(([key]) => key)).toEqual(KEYS);
  });

  it("the gear of somebody suspended or inactive waits, like her row", async () => {
    for (const status of ["SUSPENDED", "INACTIVE"] as const) {
      const { id } = await volunteer({ status });
      await makeTrack(db, { personId: id, startedOn: plus(-30), gearPlannedOn: day });
      const lines = await linesOf(who("format"));
      expect(keys(lines), status).not.toContain(`gear:${id}`);
      const { groups } = await todayCorrections(db, who("format"), lines, NO_FILTER, day);
      expect(rows(groups).map((r) => r.key)).not.toContain(`TRAINEE|${id}`);
    }
  });

  it("a trainee at a past post still « Inscrit » is no post to find, whoever has the line", async () => {
    const p = await volunteer();
    await makeTrack(db, { personId: p.id, startedOn: plus(-60), gearDoneOn: plus(-20) });
    await passCore(p.id);
    const row = async (key: string) => {
      const lines = await linesOf(who(key));
      const { groups } = await todayCorrections(db, who(key), lines, NO_FILTER, day);
      return rows(groups).find((r) => r.key === `TRAINEE|${p.id}`)?.action.label;
    };
    expect(await row("format")).toBe("Placer");
    const mission = await makeMission(db, { date: plus(-2) });
    await db.missionAttendance.create({
      data: { missionId: mission.id, personId: p.id, role: "TRAINEE" },
    });
    // The line is for ACTION and TOPAZE.
    expect(keys(await linesOf(who("format")))).not.toContain(`mission:${mission.id}`);
    expect(await row("format")).toBeUndefined();
    await dropMissions([mission.id]);
  });

  it("a dossier sent and not signed: a line after the delay of the rule, while it is active", async () => {
    const p = await makePerson(db);
    await db.candidacy.create({ data: { personId: p.id, stage: "FILE" } });
    const link = await db.dossierLink.create({
      data: {
        personId: p.id,
        tokenHash: `fictif-${p.id}`,
        createdAt: plus(-5),
        expiresAt: plus(20),
      },
    });
    const was = await db.reminderRule.findMany({ where: { trigger: "DOSSIER_UNSIGNED" } });
    expect(was.length).toBeGreaterThan(0);
    const rule = (data: { active?: boolean; offsetDays?: number }) =>
      db.reminderRule.updateMany({ where: { trigger: "DOSSIER_UNSIGNED" }, data });
    const line = async () =>
      (await linesOf(who("topaze"))).find((l) => l.key === `arrival:${p.id}`);
    try {
      await rule({ active: true, offsetDays: 5 });
      expect(await line()).toMatchObject({
        day: isoDay(day),
        reason: "Dossier envoyé le 31 octobre, pas encore signé",
        action: { type: "arrival", label: "Relancer", stage: "FILE", followUpAt: null },
      });
      await rule({ offsetDays: 6 });
      expect(await line()).toBeUndefined();
      await rule({ offsetDays: 3 });
      expect((await line())?.day).toBe(isoDay(plus(-2)));
      await rule({ active: false });
      expect(await line()).toBeUndefined();
      await rule({ active: true });
      await db.dossierLink.update({ where: { id: link.id }, data: { revokedAt: day } });
      expect(await line()).toBeUndefined();
    } finally {
      for (const { id, active, offsetDays } of was)
        await db.reminderRule.update({ where: { id }, data: { active, offsetDays } });
    }
  });

  it("« Candidats »: a step for every open candidacy, the button of the line when there is one", async () => {
    // LASER follows no candidate: her steps are the same as those of TOPAZE.
    const steps = await candidateSteps(db, who("laser"), day);
    const { cards } = await candidacyBoard(
      db,
      who("laser"),
      { owner: "all", overdueOnly: false, source: null, showAbandoned: false },
      day,
    );
    expect(cards.length).toBeGreaterThan(3);
    expect(cards.filter((c) => !steps.has(c.candidacyId))).toEqual([]);
    const lines = (await linesOf(who("topaze"))).filter((l) => l.kind === "ARRIVAL");
    expect(lines.length).toBeGreaterThan(1);
    const refs = new Map(cards.map((c) => [`arrival:${c.personId}`, c.candidacyId]));
    for (const line of lines) {
      const id = refs.get(line.key) ?? line.key.slice("arrival:".length);
      const step = steps.get(id);
      // An engaged candidate whose row says to send the dossier: « Envoyer ».
      if (step?.action.label === "Envoyer") expect(line.action.label).toBe("Appeler");
      else expect(step?.action, line.title).toEqual(line.action);
    }
    // The row, its button and its window say the same name.
    const person = await makePerson(db, { firstName: "Iris", usageName: "Usage" });
    const { id } = await db.candidacy.create({ data: { personId: person.id } });
    const board = await candidacyBoard(
      db,
      who("laser"),
      { owner: "all", overdueOnly: false, source: null, showAbandoned: false },
      day,
    );
    expect(board.cards.find((c) => c.candidacyId === id)?.name).toBe("Iris Usage");
    const [action] = [...(await candidateSteps(db, who("laser"), day))]
      .filter(([key]) => key === id)
      .map(([, step]) => step.action);
    expect(action).toMatchObject({ name: "Iris Usage" });
  });

  it("the owner of a candidacy sees it on top of the functions, and her points later", async () => {
    const person = await makePerson(db, { firstName: "Iris" });
    const candidacy = await db.candidacy.create({
      data: { personId: person.id, followUpAt: day, ownerId: who("laser").userId },
    });
    const key = `arrival:${person.id}`;
    expect(keys(await linesOf(who("laser")))).toContain(key);
    expect(keys(await linesOf(who("diamant")))).toContain(key);
    expect(keys(await linesOf(who("action")))).not.toContain(key);
    await db.candidacy.update({
      where: { id: candidacy.id },
      data: { stage: "DONE", closedAt: day },
    });
    await db.person.update({
      where: { id: person.id },
      data: { status: "ACTIVE", nivol: testNivol(), entryDate: day },
    });
    await db.followUp.create({
      data: { personId: person.id, kind: "THREE_MONTHS", scheduledAt: day },
    });
    const point = (lines: TodayLine[]) => lines.find((l) => l.key === `point:${person.id}`);
    expect(point(await linesOf(who("laser")))?.reason).toBe("Point à 3 mois, avec toi");
    expect(point(await linesOf(who("diamant")))?.reason).toBe("Point à 3 mois, avec Sacha Démo");
    expect(point(await linesOf(who("action")))).toBeUndefined();
  });

  it("a deactivated owner loses nothing for the others", async () => {
    const owner = await makeUser(db, { name: "Partie Fictive", active: false });
    const person = await makePerson(db);
    await db.candidacy.create({
      data: { personId: person.id, followUpAt: day, ownerId: owner.id },
    });
    const key = `arrival:${person.id}`;
    expect(keys(await linesOf(who("diamant")))).toContain(key);
    await deactivate("DIAMANT", "TOPAZE");
    expect(keys(await linesOf(who(NO_FUNCTION)))).toContain(key);
  });

  it("missions go by type, and the creator sees hers", async () => {
    const seen = async (key: string) => keys(await linesOf(who(key)), "ATTENDANCE");
    const poste = await makeMission(db, { date: plus(-1), createdById: who(NO_FUNCTION).userId });
    const urgence = await makeMission(db, { type: "URGENCE", date: day });
    const { id: personId } = await volunteer();
    for (const missionId of [poste.id, urgence.id])
      await db.missionAttendance.create({ data: { missionId, personId } });
    const [p, u] = [`mission:${poste.id}`, `mission:${urgence.id}`];
    expect(await seen(NO_FUNCTION)).toEqual([p]);
    expect(await seen("action")).toEqual(expect.arrayContaining([p]));
    expect(await seen("action")).not.toContain(u);
    expect(await seen("laser")).toEqual(expect.arrayContaining([u]));
    expect(await seen("laser")).not.toContain(p);
    expect(await seen("topaze")).toEqual(expect.arrayContaining([p, u]));
    expect(await seen("diamant")).toEqual([]);
    await deactivate("LASER", "TOPAZE");
    expect(await seen("diamant")).toContain(u);
    expect(await seen("diamant")).not.toContain(p);
    await dropMissions([poste.id, urgence.id]);
  });

  it("a private task of somebody else never appears, even when nobody holds a function", async () => {
    const { id } = await createTodo(db, who("laser"), {
      title: "Tâche privée (fictive)",
      dueDate: isoDay(day),
    });
    await nobodyFollows();
    for (const key of KEYS) {
      const seen = keys(await linesOf(who(key)));
      expect(seen.includes(`todo:${id}`), key).toBe(key === "laser");
    }
  });

  it("archived people never appear", async () => {
    await nobodyFollows();
    const actor = who(NO_FUNCTION);
    const before = await linesOf(actor);
    const about = before.flatMap((l) => {
      const [kind, id] = l.key.split(":");
      return ["point", "arrival", "pause", "gear"].includes(kind ?? "") ? [id ?? ""] : [];
    });
    const waiting = (
      await pendingResults(db, actor, { day, newVolunteerMonths: 12, alertDays: 90 })
    ).flatMap((r) => r.people.map((p) => p.personId));
    const ids = [...new Set([...about, ...waiting])];
    expect(ids.length).toBeGreaterThan(8);
    await db.person.updateMany({ where: { id: { in: ids } }, data: { archivedAt: day } });
    try {
      const kinds = new Set((await linesOf(actor)).map((l) => l.kind));
      expect([...kinds].filter((k) => k !== "TODO" && k !== "ATTENDANCE")).toEqual([]);
    } finally {
      await db.person.updateMany({ where: { id: { in: ids } }, data: { archivedAt: null } });
    }
  });
});

describe("same people as before", () => {
  it.each(KEYS)("%s: the tasks of « À faire », up to Sunday", async (key) => {
    const { open } = await myTodoLists(db, who(key), day);
    const lines = (await linesOf(who(key))).filter((l) => l.kind === "TODO");
    const due = open.filter((t) => t.dueDate !== null && t.dueDate <= SUNDAY);
    expect(lines.map((l) => l.key)).toEqual(
      due
        .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""))
        .map((t) => `todo:${t.id}`),
    );
    for (const t of due) {
      const from = t.mine?.assignedByName;
      const reason = lines.find((l) => l.key === `todo:${t.id}`)?.reason;
      expect(reason).toBe(
        [
          from && `Confiée par ${from}`,
          t.project?.name,
          t.person?.state === "visible" && t.person.name,
        ]
          .filter(Boolean)
          .join(", "),
      );
    }
  });

  it.each(KEYS)("%s: the folded lists are « À faire » and the deleted tasks", async (key) => {
    const actor = who(key);
    const gone = [1, 2].map((n) => createTodo(db, actor, { title: `Supprimée ${String(n)}` }));
    for (const { id } of await Promise.all(gone)) await archiveTodo(db, actor, { todoId: id });
    const now = new Date();
    const { open, done, restorable } = await myTodoLists(db, actor, now);
    const ids = async (where: Prisma.TodoWhereInput) =>
      (await db.todo.findMany({ where, select: { id: true } })).map((t) => t.id).sort();
    const month = { gte: new Date(now.getTime() - 30 * 86_400_000) };
    const own = {
      archivedAt: null,
      assignees: { some: { userId: actor.userId, removedAt: null } },
    };
    expect(open.map((t) => t.id).sort()).toEqual(await ids({ ...own, completedAt: null }));
    expect(done.map((t) => t.id).sort()).toEqual(await ids({ ...own, completedAt: month }));
    expect(restorable.length).toBeGreaterThanOrEqual(2);
    expect(restorable.map((t) => t.id).sort()).toEqual(
      await ids({ ownerId: actor.userId, archivedAt: month }),
    );
  });

  it("the trainees are those of the board, with the same steps", async () => {
    const board = (await traineeBoard(db, who("format"), {}, day)).rows;
    const undated = ["MODULE", "GEAR", "POST", "ARRIVAL", "PSE"];
    const waiting = board.filter((r) => undated.includes(r.steps.next));
    expect(waiting.length).toBeGreaterThan(0);
    const { groups } = await todayCorrections(db, who("format"), [], NO_FILTER, day);
    const shown = rows(groups).filter((r) => r.code === "TRAINEE");
    expect(shown.map((r) => r.personId)).toEqual(waiting.map((r) => r.personId));
  });

  it("the B3 group is « B3 à vérifier »", async () => {
    const { groups } = await todayCorrections(db, who("topaze"), [], NO_FILTER, day);
    const b3 = groups.find((g) => g.code === "B3_DUE");
    const before = await peopleWithoutB3(db, day);
    expect(before.length).toBeGreaterThan(0);
    expect(b3?.rows.map((r) => r.personId).sort()).toEqual(before);
  });

  it.each(KEYS)("%s: « Toutes » has everybody that « Suivi » showed for the B3", async (key) => {
    const actor = who(key);
    const all = parseAlertFilters({ pour: "tous" });
    const { groups } = await todayCorrections(db, actor, await linesOf(actor), all, day);
    const rows = groups.find((g) => g.code === "B3_DUE")?.rows ?? [];
    const before = await peopleWithoutB3(db, day);
    expect(rows.map((r) => r.personId).sort()).toEqual(before);
    expect(rows.map((r) => r.message).join()).not.toMatch(/mention/i);
  });

  it("results are « Résultats à saisir », plus the dates that end today", async () => {
    await nobodyFollows();
    const actor = who(NO_FUNCTION);
    const reference = await makeReference(db);
    const people = await Promise.all([1, 2].map(() => volunteer()));
    const today = await db.trainingSession.create({
      data: {
        referenceId: reference.id,
        startDate: plus(-1),
        endDate: day,
        records: {
          create: people.map((p) => ({
            personId: p.id,
            referenceId: reference.id,
            result: "REGISTERED" as const,
            date: plus(-1),
          })),
        },
      },
    });
    const { toEnter } = await trainingDates(db, actor, day);
    expect(toEnter.length).toBeGreaterThan(0);
    const lines = (await linesOf(actor)).filter((l) => l.kind === "RESULT");
    const expected = toEnter.map(
      (r) => `result:${r.sessionId ?? `${r.referenceId}|${isoDay(r.startDate)}`}`,
    );
    expect(keys(lines).sort()).toEqual([...expected, `result:${today.id}`].sort());
    expect(lines.find((l) => l.key === `result:${today.id}`)).toMatchObject({
      group: "today",
      title: `Résultats ${reference.code}`,
      reason: "2 inscrits",
    });
    // « Valider » of one person knows, like the page, whether a failure calls her back.
    for (const line of lines) {
      if (line.action.type !== "result") continue;
      const { recordId } = line.action;
      const same = toEnter.flatMap((r) => r.people).find((p) => p.recordId === recordId);
      expect(line.action.comesBack).toBe(same?.comesBackAfterMiss);
    }
    await db.trainingRecord.deleteMany({ where: { sessionId: today.id } });
    await db.trainingSession.delete({ where: { id: today.id } });
  });

  it("attendance is « À confirmer » of the missions", async () => {
    const { toConfirm } = await listMissions(db, who("topaze"), { type: null, pastLimit: 1 }, day);
    expect(toConfirm.length).toBeGreaterThan(0);
    const lines = (await linesOf(who("topaze"))).filter((l) => l.kind === "ATTENDANCE");
    expect(lines.map((l) => [l.key, l.reason]).sort()).toEqual(
      toConfirm
        .map((m) => [
          `mission:${m.id}`,
          `${String(m.registered)} ${m.registered > 1 ? "présences" : "présence"} à confirmer`,
        ])
        .sort(),
    );
  });

  it("points are those of « Suivi » up to Sunday, one per person, the earliest", async () => {
    await nobodyFollows();
    const twice = await volunteer();
    await db.followUp.createMany({
      data: [plus(1), plus(-2)].map((scheduledAt) => ({
        personId: twice.id,
        kind: "OTHER" as const,
        scheduledAt,
      })),
    });
    const board = await followUpBoard(db, who(NO_FUNCTION), { owner: "all" }, day);
    const earliest = new Map<string, string>();
    for (const p of board) {
      const on = isoDay(p.scheduledAt);
      if (on <= SUNDAY && !earliest.has(p.personId)) earliest.set(p.personId, p.id);
    }
    const lines = (await linesOf(who(NO_FUNCTION))).filter((l) => l.kind === "POINT");
    const shown = lines.flatMap((l) => (l.action.type === "point" ? [l.action.point] : []));
    expect(shown.map((p) => p.id).sort()).toEqual([...earliest.values()].sort());
    expect(shown.find((p) => p.personId === twice.id)).toMatchObject({
      scheduledAt: plus(-2),
      otherOpenAt: plus(1),
    });
    await db.followUp.deleteMany({ where: { personId: twice.id } });
  });

  it("dossiers to countersign are those of « Chiffres », whatever the candidacy", async () => {
    const people = await Promise.all([1, 2, 3].map(() => makePerson(db)));
    const [open, closed, archived] = people;
    if (!open || !closed || !archived) throw new Error("people");
    await db.candidacy.create({ data: { personId: open.id, stage: "FILE" } });
    await db.candidacy.create({
      data: {
        personId: closed.id,
        stage: "ABANDONED",
        abandonReason: "OTHER",
        closedAt: day,
      },
    });
    for (const p of people)
      await db.dossierSubmission.create({
        data: { personId: p.id, status: "SIGNED", signedAt: new Date("2026-11-03T23:30:00.000Z") },
      });
    await db.person.update({ where: { id: archived.id }, data: { archivedAt: day } });
    const ids = await dossiersToCountersign(db);
    const days = await dossierSignedDays(db);
    expect([...days.keys()].sort()).toEqual([...ids].sort());
    // Paris: already the 4th.
    expect(days.get(open.id)).toBe("2026-11-04");
    const lines = await linesOf(who("diamant"));
    const mine = lines.filter((l) => l.action.label === "Contresigner").map((l) => l.key);
    expect(mine).toEqual(expect.arrayContaining([`arrival:${open.id}`, `arrival:${closed.id}`]));
    expect(mine).not.toContain(`arrival:${archived.id}`);
    // Countersigned, on any screen: the lines leave.
    await db.dossierSubmission.updateMany({
      where: { personId: { in: people.map((p) => p.id) } },
      data: { status: "COMPLETE" },
    });
    expect(keys(await linesOf(who("diamant")))).not.toContain(`arrival:${closed.id}`);
  });
});

describe("a line leaves when its fact is settled, here or elsewhere, by anybody", () => {
  /** The line is there for `mine`; after `act`, it is gone, and its alerts too. */
  async function leaves(mine: string, key: string, act: (line: TodayLine) => Promise<unknown>) {
    const line = (await linesOf(who(mine))).find((l) => l.key === key);
    if (!line) throw new Error(`no line ${key}`);
    await act(line);
    const lines = await linesOf(who(mine));
    expect(keys(lines)).not.toContain(key);
    const told = new Set(line.tells.map(factKey));
    const { groups } = await todayCorrections(db, who(mine), lines, NO_FILTER, day);
    expect(rows(groups).filter((r) => told.has(r.key))).toEqual([]);
  }
  it("a task", async () => {
    const create = async () =>
      (
        await createTodo(db, who("topaze"), {
          title: "Tâche fictive",
          dueDate: isoDay(day),
          assigneeIds: [who("action").userId],
        })
      ).id;
    const acts: ((todoId: string) => Promise<unknown>)[] = [
      (todoId) => setTodoCompleted(db, who("action"), { todoId, completed: true }),
      (todoId) => setTodoCompleted(db, who("laser"), { todoId, completed: true }),
      (todoId) => updateTodo(db, who("action"), { todoId, dueDate: isoDay(plus(4)) }),
      (todoId) => updateTodo(db, who("topaze"), { todoId, assigneeIds: [who("laser").userId] }),
      (todoId) => archiveTodo(db, who("topaze"), { todoId }),
    ];
    for (const act of acts) {
      const id = await create();
      await leaves("action", `todo:${id}`, () => act(id));
    }
  });

  it("a point: noted with its dialog, postponed by somebody else, or she leaves", async () => {
    const create = async () => {
      const p = await volunteer();
      await db.followUp.create({
        data: { personId: p.id, kind: "ANNUAL", scheduledAt: plus(-1) },
      });
      return p.id;
    };
    const noted = await create();
    await leaves("topaze", `point:${noted}`, (line) => {
      if (line.action.type !== "point") throw new Error("action");
      const { id: followUpId, scheduledAt: seenDate } = line.action.point;
      return completeFollowUp(
        db,
        who("diamant"),
        { followUpId, doneAt: day, conductedById: null, summary: null, nextDate: null, seenDate },
        day,
      );
    });
    const moved = await create();
    await leaves("topaze", `point:${moved}`, () =>
      planFollowUp(db, who("laser"), { personId: moved, date: plus(4), seenDate: plus(-1) }, day),
    );
    const gone = await create();
    await leaves("topaze", `point:${gone}`, () => leave(gone));
  });

  const leave = (personId: string) =>
    changePersonStatus(
      db,
      who("laser"),
      statusChangeSchema.parse({
        personId,
        status: "LEFT",
        leftAt: isoDay(day),
        leftReason: "MOVED",
      }),
      day,
    );

  it("a candidate: next reminder from the line, or closed by somebody else", async () => {
    const create = async () => {
      const p = await makePerson(db);
      await db.candidacy.create({
        data: { personId: p.id, stage: "MEETING", followUpAt: plus(-2) },
      });
      return p.id;
    };
    const reminded = await create();
    await leaves("diamant", `arrival:${reminded}`, (line) => {
      if (line.action.type !== "arrival") throw new Error("action");
      const { stage: seenStage } = line.action;
      const { candidacyId, followUpAt, nextAction } = line.action;
      return planCandidacyReminder(
        db,
        who("diamant"),
        {
          candidacyId,
          followUpAt: plus(4),
          nextAction: null,
          seenFollowUpAt: followUpAt === null ? null : d(followUpAt),
          seenNextAction: nextAction,
          seenStage,
        },
        day,
      );
    });
    const abandoned = await create();
    const { id: candidacyId } = await db.candidacy.findFirstOrThrow({
      where: { personId: abandoned },
    });
    await leaves("topaze", `arrival:${abandoned}`, () =>
      changeStage(
        db,
        who("laser"),
        {
          candidacyId,
          expectedStage: "MEETING",
          toStage: "ABANDONED",
          note: null,
          abandonReason: "OTHER",
          nextAction: null,
          followUpAt: null,
        },
        day,
      ),
    );
  });

  it("a result: validated on the spot, or its date moved by somebody else", async () => {
    const create = async () => {
      const p = await volunteer();
      const reference = await makeReference(db);
      const session = await db.trainingSession.create({
        data: { referenceId: reference.id, startDate: plus(-3) },
      });
      const { id } = await db.trainingRecord.create({
        data: {
          personId: p.id,
          referenceId: reference.id,
          sessionId: session.id,
          result: "REGISTERED",
          date: plus(-3),
        },
      });
      return { recordId: id, key: `result:${session.id}` };
    };
    const validated = await create();
    await leaves("format", validated.key, (line) => {
      if (line.action.type !== "result") throw new Error("action");
      const { recordId, start, day: last } = line.action;
      return validateTraining(
        db,
        who("format"),
        { recordId, seenDate: d(start), outcome: "PASSED", date: d(last) },
        day,
      );
    });
    const moved = await create();
    await leaves("format", moved.key, () =>
      moveRegistration(db, who("laser"), { recordId: moved.recordId, day: plus(9) }, day),
    );
  });

  it("presences: confirmed, or the mission cancelled by somebody else", async () => {
    const create = async () => {
      const mission = await makeMission(db, { date: plus(-1) });
      const p = await volunteer();
      const line = await db.missionAttendance.create({
        data: { missionId: mission.id, personId: p.id },
      });
      return { missionId: mission.id, attendanceId: line.id };
    };
    const confirmed = await create();
    await leaves("action", `mission:${confirmed.missionId}`, () =>
      saveAttendance(
        db,
        who("action"),
        {
          missionId: confirmed.missionId,
          lines: [
            {
              attendanceId: confirmed.attendanceId,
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
            },
          ],
        },
        day,
      ),
    );
    const cancelled = await create();
    await leaves("topaze", `mission:${cancelled.missionId}`, () =>
      cancelMission(db, who("laser"), { missionId: cancelled.missionId, reason: "Pluie" }),
    );
  });

  it("a pause: active again, a new date, or a departure told by somebody else", async () => {
    const create = async () =>
      (await volunteer({ status: "PAUSED", pausedAt: plus(-60), pauseUntil: plus(-1) })).id;
    const back = await create();
    await leaves("topaze", `pause:${back}`, () =>
      changePersonStatus(
        db,
        who("diamant"),
        statusChangeSchema.parse({ personId: back, status: "ACTIVE" }),
        day,
      ),
    );
    const longer = await create();
    await leaves("topaze", `pause:${longer}`, () =>
      changePersonStatus(
        db,
        who("diamant"),
        statusChangeSchema.parse({
          personId: longer,
          status: "PAUSED",
          pauseUntil: isoDay(plus(30)),
        }),
        day,
      ),
    );
    const gone = await create();
    await leaves("topaze", `pause:${gone}`, () => leave(gone));
  });

  it("the gear: done, without a date any more, or the track closed", async () => {
    const create = async () => {
      const p = await volunteer();
      await makeTrack(db, { personId: p.id, startedOn: plus(-30), gearPlannedOn: plus(-1) });
      return p.id;
    };
    const seen = { state: "PLANNED" as const, on: plus(-1) };
    const acts: ((personId: string) => Promise<unknown>)[] = [
      (personId) => setGear(db, who("format"), { personId, seen, step: "DONE", on: day }, day),
      (personId) =>
        setGear(db, who("laser"), { personId, seen, step: "PLANNED", on: plus(6) }, day),
      (personId) => setGear(db, who("laser"), { personId, seen, step: "CLEARED" }, day),
      (personId) => stopTrack(db, who("laser"), { personId }, day),
    ];
    for (const act of acts) {
      const id = await create();
      await leaves("format", `gear:${id}`, () => act(id));
    }
  });
});

describe("« À corriger » with its filters", () => {
  const views = [
    { pour: "tous" },
    { regle: "FOLLOW_UP_OVERDUE" },
    { regle: "CORE_INCOMPLETE", pour: "moi" },
    { regle: "RESULT_PENDING", priorite: "LOW" },
    { priorite: "HIGH", pour: "tous" },
    { pour: "tous", responsable: "moi" },
    { personne: "P-00002" },
    { personne: "P-99999" },
  ];
  it.each(views)("%o: the alerts of the former page, told ones included", async (raw) => {
    const filters = parseAlertFilters(raw);
    for (const key of ["topaze", "diamant", "laser", NO_FUNCTION]) {
      const actor = who(key);
      const lines = await linesOf(actor);
      const seen = await todayCorrections(db, actor, lines, filters, day);
      const page = await formerAlerts(db, actor, raw, day);
      const alerts = rows(seen.groups).filter((r) => r.code !== "TRAINEE");
      expect(alerts.map((r) => r.key).sort()).toEqual(page.alerts.map(factKey).sort());
      expect(seen.personName).toBe(page.personName);
      expect(seen.shown).toBe(rows(seen.groups).length);
      // The counter never depends on the filters.
      const plain = await todayCorrections(db, actor, lines, NO_FILTER, day);
      expect(seen.mine).toBe(plain.mine);
    }
  });

  it("« Pour moi » keeps the priority and « Mes candidats » without repeating a line", async () => {
    const actor = who("topaze");
    const lines = await linesOf(actor);
    const all = await todayCorrections(db, actor, lines, NO_FILTER, day);
    const low = parseAlertFilters({ priorite: "LOW" });
    const seen = await todayCorrections(db, actor, lines, low, day);
    expect(seen.groups).toEqual(all.groups.filter((g) => g.priority === "LOW"));
    const own = parseAlertFilters({ responsable: "moi" });
    const mine = await todayCorrections(db, who("diamant"), [], own, day);
    expect(rows(mine.groups).every((r) => r.ownerId === who("diamant").userId)).toBe(true);
  });
});

describe("« À venir »", () => {
  it("the next five within 14 days, the same for everybody, without any name of a person", async () => {
    const names = (items: Awaited<ReturnType<typeof comingUp>>) => items.map((i) => i.name);
    const withPeople = [
      await makeMission(db, { name: "Aujourd'hui avec du monde", date: day }),
      await makeMission(db, { name: "Demain", date: plus(1) }),
    ];
    const missions = await Promise.all([
      makeMission(db, { name: "Aujourd'hui, personne", date: day }),
      makeMission(db, {
        name: "Annulée",
        date: plus(1),
        cancelledAt: day,
        cancelledById: who("topaze").userId,
        cancelReason: "Pluie",
      }),
      makeMission(db, { name: "Trop loin", date: plus(15) }),
    ]);
    const p = await volunteer({ firstName: "Zélie" });
    for (const m of withPeople)
      await db.missionAttendance.create({ data: { missionId: m.id, personId: p.id } });
    try {
      const items = await comingUp(db, who("topaze"), day);
      expect(items).toHaveLength(5);
      expect(names(items)).toEqual(expect.arrayContaining(["Aujourd'hui, personne", "Demain"]));
      expect(names(items)).not.toContain("Aujourd'hui avec du monde");
      expect(names(items)).not.toContain("Annulée");
      expect(items.find((i) => i.name === "Demain")?.registered).toBe(1);
      expect(items.map((i) => i.day)).toEqual(items.map((i) => i.day).sort());
      expect(items.every((i) => i.day >= isoDay(day) && i.day <= isoDay(plus(14)))).toBe(true);
      expect(JSON.stringify(items)).not.toContain("Zélie");
      expect(await comingUp(db, who(NO_FUNCTION), day)).toEqual(items);
      // No date is both a line and to come.
      const lines = keys(await linesOf(who("topaze")));
      const both = items.filter((i) => lines.includes(i.key.replace("training:", "result:")));
      expect(both).toEqual([]);
    } finally {
      await dropMissions([...withPeople, ...missions].map((m) => m.id));
    }
  });

  it("a training of several days stays until its last day; imported lines make one date", async () => {
    const far = plus(1000);
    const from = (days: number) => new Date(far.getTime() + days * 86_400_000);
    const reference = await makeReference(db);
    const people = await Promise.all([1, 2, 3].map(() => volunteer()));
    const [a, b, c] = people;
    if (!a || !b || !c) throw new Error("people");
    const running = await db.trainingSession.create({
      data: { referenceId: reference.id, startDate: from(-1), endDate: from(1) },
    });
    const line = (personId: string, date: Date, sessionId: string | null) =>
      db.trainingRecord.create({
        data: { personId, referenceId: reference.id, result: "REGISTERED", date, sessionId },
      });
    await line(a.id, from(-1), running.id);
    await line(b.id, from(3), null);
    await line(c.id, from(3), null);
    const seen = async (on: Date) =>
      (await comingUp(db, who("topaze"), on)).filter((i) => i.name === reference.code);
    expect(await seen(far)).toEqual([
      {
        key: `training:${running.id}`,
        kind: "TRAINING",
        day: isoDay(far),
        name: reference.code,
        registered: 1,
        href: `/formations/sessions/${running.id}`,
      },
      {
        key: `training:${reference.id}|${isoDay(from(3))}`,
        kind: "TRAINING",
        day: isoDay(from(3)),
        name: reference.code,
        registered: 2,
        href: `/formations?date=${reference.id}_${isoDay(from(3))}`,
      },
    ]);
    // On its last day it is a result to enter.
    expect((await seen(from(1))).map((i) => i.registered)).toEqual([2]);
    expect(keys(await linesOf(who("format"), from(1)))).toContain(`result:${running.id}`);
  });
});

describe("cost: these lines run on every page", () => {
  async function counted<T>(read: (on: Db) => Promise<T>) {
    const queries: string[] = [];
    const on = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      await on.$queryRaw`SELECT 1`;
      queries.length = 0;
      const start = performance.now();
      await read(on);
      return { count: queries.length, ms: performance.now() - start };
    } finally {
      await on.$disconnect();
    }
  }
  /** What the page reads: lines, corrections, coming dates, and the lists of tasks. */
  const page = async (on: Db) => {
    const actor = who("topaze");
    const { lines, context } = await todayLines(on, actor, day);
    await Promise.all([
      todayCorrections(on, actor, lines, NO_FILTER, day, context),
      comingUp(on, actor, day, context),
      myTodoLists(on, actor),
    ]);
  };

  it("a fixed number of queries, under 300 ms with 500 people more", async () => {
    const lines = (on: Db) => todayLines(on, who("topaze"), day);
    // One result alone: what « Valider » needs is read too.
    const alone = await volunteer();
    const training = await makeReference(db);
    await db.trainingRecord.create({
      data: {
        personId: alone.id,
        referenceId: training.id,
        result: "REGISTERED",
        date: plus(-1),
      },
    });
    const few = { lines: await counted(lines), page: await counted(page) };
    await db.person.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        id: `many_${String(i)}`,
        firstName: `Nombreux${String(i)}`,
        lastName: "Fictif",
        status: i % 5 === 0 ? ("CANDIDATE" as const) : ("ACTIVE" as const),
        nivol: i % 5 === 0 ? null : testNivol(),
      })),
    });
    const ids = Array.from({ length: 500 }, (_, i) => `many_${String(i)}`);
    await db.candidacy.createMany({
      data: ids.filter((_, i) => i % 5 === 0).map((personId) => ({ personId, followUpAt: day })),
    });
    await db.followUp.createMany({
      data: ids
        .filter((_, i) => i % 5 !== 0)
        .map((personId) => ({ personId, kind: "ANNUAL" as const, scheduledAt: day })),
    });
    const reference = await db.referenceItem.findFirstOrThrow({ where: { code: "PSC" } });
    await db.trainingRecord.createMany({
      data: ids.map((personId, i) => ({
        personId,
        referenceId: reference.id,
        result: "REGISTERED" as const,
        date: plus(-(i % 100)),
      })),
    });
    const many = { lines: await counted(lines), page: await counted(page) };
    expect(many.lines.count).toBe(few.lines.count);
    expect(many.page.count).toBe(few.page.count);
    // 24, plus who holds the PSE, for its common core.
    expect(many.lines.count).toBeLessThanOrEqual(25);
    expect(many.page.count).toBeLessThanOrEqual(60);
    const best = Math.min(many.lines.ms, (await counted(lines)).ms, (await counted(lines)).ms);
    expect(best).toBeLessThan(300);
  }, 60_000);
});
