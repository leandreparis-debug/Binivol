import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { statusChangeSchema } from "@/lib/personForms";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { b3ToCheck, readPersonSensitive, recordB3Check } from "@/server/sensitive";
import {
  completeFollowUp,
  followUpBoard,
  mentorshipBoard,
  planFollowUp,
} from "@/server/services/followUps";
import { changePersonStatus } from "@/server/services/personWrites";
import { makePerson, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "diamant", "action"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error(key);
    actors[key] = actor;
  }
}, 180_000);

describe("departure, pause and return", () => {
  it("a departure closes the mentorships although the form no longer speaks of them", async () => {
    const mentorship = await db.mentorship.findFirstOrThrow({
      where: { endDate: null, mentee: { status: "ACTIVE" }, startDate: { lt: day } },
    });
    // Exactly what the form sends: no `endMentorships`.
    const result = await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId: mentorship.menteeId,
        status: "LEFT",
        leftAt: "2026-11-05",
        leftReason: "MOVED",
        endAppointments: false,
      }),
      day,
    );
    expect(result.endedMentorships).toBeGreaterThanOrEqual(1);
    const closed = await db.mentorship.findUniqueOrThrow({ where: { id: mentorship.id } });
    expect(closed.endDate?.toISOString().slice(0, 10)).toBe("2026-11-05");
  });

  it("departure ends the appointments and the mentorships in one transaction, computes the purge date", async () => {
    const appointment = await db.appointment.findFirstOrThrow({
      where: { endDate: null, cancelledAt: null, person: { status: "ACTIVE" } },
    });
    const personId = appointment.personId;
    const mentorship = await db.mentorship.findFirst({ where: { endDate: null } });
    if (mentorship)
      await db.mentorship.update({ where: { id: mentorship.id }, data: { mentorId: personId } });
    const result = await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId,
        status: "LEFT",
        leftAt: "2026-11-01",
        leftReason: "MOVED",
        endAppointments: true,
        endMentorships: true,
      }),
      day,
    );
    expect(result.endedAppointments).toBeGreaterThanOrEqual(1);
    if (mentorship) expect(result.endedMentorships).toBeGreaterThanOrEqual(1);
    const person = await db.person.findUniqueOrThrow({ where: { id: personId } });
    expect(person.status).toBe("LEFT");
    expect(person.purgeEligibleAt?.toISOString().slice(0, 10)).toBe("2031-11-01");
    expect(
      await db.appointment.count({ where: { personId, endDate: null, cancelledAt: null } }),
    ).toBe(0);

    // Return of a former volunteer: DIAMANT may not use the TOPAZE status change…
    await expect(
      changePersonStatus(
        db,
        who("topaze"),
        statusChangeSchema.parse({ personId, status: "ACTIVE" }),
        day,
      ),
    ).rejects.toThrow("Le motif du retour est obligatoire.");
    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId,
        status: "ACTIVE",
        reason: "Revient dans la région (fictif)",
      }),
      day,
      { onlyReturn: true },
    );
    const back = await db.person.findUniqueOrThrow({ where: { id: personId } });
    expect(back).toMatchObject({ status: "ACTIVE", purgeEligibleAt: null, leftAt: null });
    expect(await db.auditLog.count({ where: { entityId: personId, field: "statusReason" } })).toBe(
      1,
    );
    await expect(
      changePersonStatus(
        db,
        who("topaze"),
        statusChangeSchema.parse({ personId, status: "INACTIVE" }),
        day,
        {
          onlyReturn: true,
        },
      ),
    ).rejects.toThrow(/Seule une personne partie/);
  });

  it("pause keeps its dates; resume clears them; a refused change writes nothing", async () => {
    const p = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", nivol: { not: null } },
      orderBy: { ref: "desc" },
    });
    // A return planned before the start: refused by the schema, nothing written.
    expect(() =>
      statusChangeSchema.parse({
        personId: p.id,
        status: "PAUSED",
        pausedAt: "2026-11-10",
        pauseUntil: "2026-11-01",
      }),
    ).toThrow(/avant le début de la pause/);
    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId: p.id,
        status: "PAUSED",
        pauseUntil: "2027-01-15",
        pauseReason: "Stage (fictif)",
      }),
      day,
    );
    expect(await db.person.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
      status: "PAUSED",
      pausedAt: day,
      pauseReason: "Stage (fictif)",
    });
    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({ personId: p.id, status: "ACTIVE" }),
      day,
    );
    expect(await db.person.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
      status: "ACTIVE",
      pausedAt: null,
      pauseUntil: null,
    });
  });
});

describe("B3", () => {
  it("one check per civil year; recorded and read by every account; reads journaled", async () => {
    const list = await b3ToCheck(db, who("topaze"), day);
    expect(list.length).toBeGreaterThan(0);
    const target = list[0];
    if (!target) throw new Error("b3");
    expect(await b3ToCheck(db, who("diamant"), day)).toEqual(list);
    await recordB3Check(db, who("diamant"), {
      personId: target.personId,
      checkedAt: day,
      status: "FLAGGED",
    });
    await expect(
      recordB3Check(db, who("topaze"), {
        personId: target.personId,
        checkedAt: new Date("2026-12-01T00:00:00Z"),
        status: "CLEAR",
      }),
    ).rejects.toThrow(/une vérification par année civile/);
    expect((await b3ToCheck(db, who("topaze"), day)).map((p) => p.personId)).not.toContain(
      target.personId,
    );
    const noFunction: Actor = { ...who("diamant"), profiles: new Set() };
    for (const actor of [who("topaze"), who("diamant"), noFunction]) {
      const before = await db.accessLog.count({ where: { personId: target.personId } });
      const view = await readPersonSensitive(db, actor, target.personId, "test");
      expect(view).toMatchObject({ b3Status: "FLAGGED", b3CheckedAt: day });
      expect(view).not.toHaveProperty("b3Restricted");
      expect(await db.accessLog.count({ where: { personId: target.personId } })).toBe(before + 1);
    }
    // The audit never holds the outcome.
    const audits = await db.auditLog.findMany({
      where: { entityId: target.personId, field: "b3Check" },
    });
    expect(JSON.stringify(audits)).not.toContain("FLAGGED");
  });
});

describe("follow-ups and mentorships", () => {
  it("completing a point plans the next annual one on the entry anniversary", async () => {
    const planned = await db.followUp.findFirstOrThrow({
      where: {
        doneAt: null,
        cancelledAt: null,
        kind: "THREE_MONTHS",
        person: { status: "ACTIVE" },
      },
      include: { person: { select: { entryDate: true } } },
    });
    await db.followUp.updateMany({
      where: { personId: planned.personId, doneAt: null, id: { not: planned.id } },
      data: { cancelledAt: new Date(), cancelReason: "test" },
    });
    const { nextFollowUpId } = await completeFollowUp(
      db,
      who("diamant"),
      {
        followUpId: planned.id,
        doneAt: day,
        conductedById: null,
        summary: "Tout va bien (fictif).",
        nextDate: null,
      },
      day,
    );
    expect(nextFollowUpId).not.toBeNull();
    const next = await db.followUp.findUniqueOrThrow({ where: { id: nextFollowUpId ?? "" } });
    expect(next.kind).toBe("ANNUAL");
    expect(next.scheduledAt?.getTime()).toBeGreaterThan(day.getTime());
    const done = await db.followUp.findUniqueOrThrow({ where: { id: planned.id } });
    expect(done).toMatchObject({
      summary: "Tout va bien (fictif).",
      conductedById: who("diamant").userId,
    });
    await expect(
      completeFollowUp(
        db,
        who("diamant"),
        { followUpId: planned.id, doneAt: day, conductedById: null, summary: null, nextDate: null },
        day,
      ),
    ).rejects.toThrow(/déjà complété/);
  });

  it("board: overdue points; mentorship of 13 months suggested to end; the same for every account", async () => {
    const board = await followUpBoard(db, who("diamant"), { owner: "all" }, day);
    expect(board.every((f) => ["overdue", "week", "month"].includes(f.bucket))).toBe(true);
    const mentorships = await mentorshipBoard(db, who("diamant"), day);
    expect(mentorships.some((m) => m.endSuggested)).toBe(true);
    expect(board.length).toBeGreaterThan(0);
    expect(await followUpBoard(db, who("action"), { owner: "all" }, day)).toEqual(board);
    expect(await mentorshipBoard(db, who("action"), day)).toEqual(mentorships);
  });

  it("boards: an archived person is not followed any more", async () => {
    const board = await followUpBoard(db, who("diamant"), { owner: "all" }, day);
    const mentorships = await mentorshipBoard(db, who("diamant"), day);
    const followed = board[0]?.personId;
    const mentee = mentorships[0]?.menteeId;
    if (!followed || !mentee) throw new Error("empty boards");
    const archived = { id: { in: [followed, mentee] } };
    await db.person.updateMany({ where: archived, data: { archivedAt: new Date() } });
    try {
      expect(await followUpBoard(db, who("diamant"), { owner: "all" }, day)).toEqual(
        board.filter((f) => f.personId !== followed && f.personId !== mentee),
      );
      expect(await mentorshipBoard(db, who("diamant"), day)).toEqual(
        mentorships.filter((m) => m.menteeId !== followed && m.menteeId !== mentee),
      );
    } finally {
      await db.person.updateMany({ where: archived, data: { archivedAt: null } });
    }
  });
});

describe("planning a follow-up", () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const open = (personId: string) =>
    db.followUp.findMany({
      where: { personId, doneAt: null, cancelledAt: null },
      orderBy: { scheduledAt: "asc" },
    });
  const plan = (personId: string, date: string, seenDate: string | null) =>
    planFollowUp(
      db,
      who("action"),
      { personId, date: d(date), seenDate: seenDate === null ? null : d(seenDate) },
      day,
    );

  /** An active person whose open points are exactly the given dates. */
  async function personWith(...dates: string[]) {
    const { id } = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", archivedAt: null },
      orderBy: { ref: "asc" },
      select: { id: true },
    });
    await db.followUp.updateMany({
      where: { personId: id, doneAt: null, cancelledAt: null },
      data: { cancelledAt: new Date(), cancelReason: "test" },
    });
    for (const date of dates) {
      await db.followUp.create({
        data: { personId: id, kind: "ANNUAL", scheduledAt: d(date) },
      });
    }
    return id;
  }

  it("creates a point when none is open; today is allowed", async () => {
    const personId = await personWith();
    const result = await plan(personId, "2026-11-06", null);
    expect(result.moved).toBe(false);
    expect(await open(personId)).toMatchObject([
      {
        id: result.id,
        kind: "OTHER",
        scheduledAt: day,
        createdById: who("action").userId,
        updatedById: who("action").userId,
      },
    ]);
    const audits = await db.auditLog.findMany({ where: { entityId: result.id } });
    expect(audits).toMatchObject([
      { action: "CREATE", entity: "FollowUp", actorId: who("action").userId },
    ]);
  });

  it("moves the open point, keeps its kind, writes both dates in the audit", async () => {
    const personId = await personWith("2026-11-20");
    const result = await plan(personId, "2026-12-15", "2026-11-20");
    expect(result.moved).toBe(true);
    expect(await open(personId)).toMatchObject([
      { id: result.id, kind: "ANNUAL", scheduledAt: d("2026-12-15") },
    ]);
    const audits = await db.auditLog.findMany({ where: { entityId: result.id } });
    expect(audits).toMatchObject([
      {
        action: "UPDATE",
        field: "scheduledAt",
        oldValue: "2026-11-20T00:00:00.000Z",
        newValue: "2026-12-15T00:00:00.000Z",
      },
    ]);
  });

  it("moves the earliest one when old data holds several", async () => {
    const personId = await personWith("2027-03-01", "2026-10-01");
    await plan(personId, "2026-12-15", "2026-10-01");
    expect((await open(personId)).map((f) => f.scheduledAt)).toEqual([
      d("2026-12-15"),
      d("2027-03-01"),
    ]);
  });

  it("refuses when the open point is not the one seen, and writes nothing", async () => {
    const changed = "Le point a changé. Recharge la page.";
    const personId = await personWith("2026-11-20");
    await expect(plan(personId, "2026-12-15", "2026-11-13")).rejects.toThrow(changed);
    await expect(plan(personId, "2026-12-15", null)).rejects.toThrow(changed);
    expect(await open(personId)).toMatchObject([{ scheduledAt: d("2026-11-20") }]);
    const without = await personWith();
    await expect(plan(without, "2026-12-15", "2026-11-20")).rejects.toThrow(changed);
    expect(await open(without)).toEqual([]);
  });

  it("two at once leave one open point", async () => {
    const personId = await personWith();
    const results = await Promise.allSettled([
      plan(personId, "2026-12-01", null),
      plan(personId, "2026-12-02", null),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await open(personId)).toHaveLength(1);
  });

  it("completing waits for the same lock, then reads the point afresh", async () => {
    const personId = await personWith("2026-11-05");
    const [point] = await open(personId);
    if (!point) throw new Error("point");
    let done: Promise<unknown> = Promise.resolve();
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`followup:${personId}`}))`;
      done = completeFollowUp(
        db,
        who("diamant"),
        { followUpId: point.id, doneAt: day, conductedById: null, summary: null, nextDate: null },
        day,
      );
      const first = await Promise.race([
        done.then(() => "completed"),
        new Promise((resolve) => setTimeout(resolve, 500, "waiting")),
      ]);
      expect(first).toBe("waiting");
      await tx.followUp.update({
        where: { id: point.id },
        data: { cancelledAt: new Date(), cancelReason: "test" },
      });
    });
    await expect(done).rejects.toThrow("Ce point de suivi est annulé.");
    expect(await open(personId)).toEqual([]);
  });

  it("refuses a past date, a candidate, a person who left and an archived one", async () => {
    const personId = await personWith();
    await expect(plan(personId, "2026-11-05", null)).rejects.toThrow(
      "Choisis une date à partir d'aujourd'hui.",
    );
    const refused = "Un suivi se planifie pour une personne active ou en pause.";
    for (const status of ["CANDIDATE", "LEFT"] as const) {
      const person = await db.person.findFirstOrThrow({ where: { status, archivedAt: null } });
      const before = await open(person.id);
      await expect(plan(person.id, "2026-12-15", null)).rejects.toThrow(refused);
      expect(await open(person.id)).toEqual(before);
    }
    await db.person.update({ where: { id: personId }, data: { archivedAt: new Date() } });
    try {
      await expect(plan(personId, "2026-12-15", null)).rejects.toThrow(refused);
    } finally {
      await db.person.update({ where: { id: personId }, data: { archivedAt: null } });
    }
    expect(await open(personId)).toEqual([]);
  });
});

describe("a point done from « Suivi »", () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const changed = "Le point a changé. Recharge la page.";
  const open = (personId: string) =>
    db.followUp.findMany({
      where: { personId, doneAt: null, cancelledAt: null },
      orderBy: { scheduledAt: "asc" },
    });

  async function late(...others: string[]) {
    const person = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      usageName: "Dusage",
      phone: "0639980011",
    });
    const [point] = await Promise.all(
      ["2026-10-28", ...others].map((date) =>
        db.followUp.create({
          data: { personId: person.id, kind: "ANNUAL", scheduledAt: d(date) },
        }),
      ),
    );
    if (!point) throw new Error("point");
    return { person, point };
  }
  const done = (
    followUpId: string,
    more: { nextKind?: "ANNUAL" | "OTHER"; seenDate?: Date; summary?: string } = {},
  ) =>
    completeFollowUp(
      db,
      who("action"),
      {
        followUpId,
        doneAt: day,
        conductedById: null,
        summary: null,
        nextDate: d("2027-02-06"),
        ...more,
      },
      day,
    );

  it("the next one has the kind asked, annual by default", async () => {
    const [first, second] = [await late(), await late()];
    await done(first.point.id, { nextKind: "OTHER" });
    await done(second.point.id);
    expect(await open(first.person.id)).toMatchObject([
      { kind: "OTHER", scheduledAt: d("2027-02-06") },
    ]);
    expect(await open(second.person.id)).toMatchObject([
      { kind: "ANNUAL", scheduledAt: d("2027-02-06") },
    ]);
  });

  it("refuses a point moved, done or cancelled since, and writes nothing", async () => {
    const { person, point } = await late();
    const seenDate = d("2026-10-28");
    await db.followUp.update({ where: { id: point.id }, data: { scheduledAt: d("2026-11-13") } });
    await expect(done(point.id, { seenDate })).rejects.toThrow(changed);
    expect(await open(person.id)).toMatchObject([{ id: point.id, summary: null }]);
    await db.followUp.update({
      where: { id: point.id },
      data: { scheduledAt: seenDate, cancelledAt: new Date(), cancelReason: "test" },
    });
    await expect(done(point.id, { seenDate })).rejects.toThrow(changed);
    expect(await open(person.id)).toEqual([]);
  });

  it("two clicks record one point and plan one", async () => {
    const { person, point } = await late();
    const seenDate = d("2026-10-28");
    const results = await Promise.allSettled([
      done(point.id, { seenDate }),
      done(point.id, { seenDate }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject({
      message: changed,
    });
    expect(await open(person.id)).toHaveLength(1);
  });

  it("the audit says a report was written, never what it says", async () => {
    const { point } = await late();
    await done(point.id, { summary: "Entretien fictif confidentiel" });
    const audits = await db.auditLog.findMany({ where: { entityId: point.id } });
    expect(audits.find((a) => a.field === "summary")).toMatchObject({ newValue: "[sensible]" });
    expect(JSON.stringify(audits)).not.toContain("confidentiel");
  });

  it("the board says how to reach her, and the other open point she has", async () => {
    const alone = await late();
    const twice = await late("2026-11-20");
    const board = await followUpBoard(db, who("action"), { owner: "all" }, day);
    const of = (personId: string) => board.filter((f) => f.personId === personId);
    expect(of(alone.person.id)).toMatchObject([
      { usageName: "Dusage", phone: "0639980011", email: null, ownerId: null, otherOpenAt: null },
    ]);
    expect(of(twice.person.id)).toMatchObject([
      { scheduledAt: d("2026-10-28"), otherOpenAt: d("2026-11-20") },
      { scheduledAt: d("2026-11-20"), otherOpenAt: d("2026-10-28") },
    ]);
    expect(JSON.stringify(board)).not.toContain("summary");
  });
});
