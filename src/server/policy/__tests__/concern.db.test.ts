import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Profile } from "@/generated/prisma/enums";
import { personHref } from "@/lib/personTabs";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import { openMail } from "@/server/mail/sealed";
import {
  concernedPeople,
  concernsActor,
  concernsSql,
  staffedProfiles,
  topicFunctionSql,
  concernedBy,
  type PersonTopic,
} from "@/server/policy/concern";
import { loadPersonFactsMany } from "@/server/policy/facts";
import { ALL_PROFILES } from "@/server/policy/matrix";
import type { Actor, PersonFacts } from "@/server/policy/types";
import type { VisibilityContext } from "@/server/policy/visibility";
import { runReminders } from "@/server/reminders/engine";
import { listUnheldFunctions } from "@/server/services/accounts";
import { runDigest } from "@/server/services/automation";
import { runPurge } from "@/server/services/purge";
import type { StorageService } from "@/server/storage/types";
import { formerAlerts } from "@/test/db/formerLists";
import { getTestDb } from "@/test/db/testDatabase";

/*
 * Who receives what. The numbers below were recorded on the demo data BEFORE
 * every account got the same rights, when alerts, reminders and digests were
 * filtered by the rights of each profile: « Pour moi » must keep them.
 *
 * Trainees of the demo (lot 6): five newcomers no longer hold a PSE nor an
 * FCPSE, and their core modules changed. Hence 5 COMPANION_MISSING, 2
 * TRAINING_EXPIRED, 2 TRAINING_EXPIRING and 2 CORE_INCOMPLETE fewer.
 *
 * A missing date of training is no alert any more (ADR-101): 5 PROFILE_INCOMPLETE fewer.
 * Nor is a training with a date taken (ADR-103): 2 CORE_INCOMPLETE and 2 TRAINING_EXPIRING fewer.
 *
 * Rows added to the demo for « Aujourd'hui » (lot 8), the rules being the same:
 * - a second pause that is over (P-00003): 1 PAUSE_RETURN_PASSED and 1
 *   PAUSE_RETURN more;
 * - a point on the day (P-00031) and one two days later (P-00043): 1, then 2
 *   FOLLOWUP_DUE more, and 2 FOLLOW_UP_OVERDUE in December;
 * - a candidate has no next date any more: 1 CANDIDACY_FOLLOW_UP_LATE fewer in
 *   December.
 *
 * Common core of the PSE (ADR-095): asked of the active and paused people only,
 * as the common core is. One suspended person fewer in COMPANION_MISSING.
 *
 * ADR-099: the FCCI is due every year for the F_CI. Three people of the demo have
 * the F_CI and no FCCI: 3 COURSE_DUE for each account, nothing else changes.
 */

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");
const KEYS = USERS.map((u) => u.key);
const NO_FUNCTION = "sans-fonction";
const actors = new Map<string, Actor>();
const keyOf = new Map<string, string>();

const storage: StorageService = {
  driver: "local",
  put: () => Promise.resolve(),
  get: () => Promise.reject(new Error("absent")),
  delete: () => Promise.resolve(),
};

function who(key: string): Actor {
  const actor = actors.get(key);
  if (!actor) throw new Error(key);
  return actor;
}

const tally = (keys: string[]) => {
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = (out[k] ?? 0) + 1;
  return out;
};

/** In SQL: Prisma would write `updated_at`, which the idle candidacy reminder reads. */
const setOwner = (candidacyId: string, ownerId: string | null) =>
  db.$executeRaw`UPDATE candidacies SET owner_id = ${ownerId} WHERE id = ${candidacyId}`;

async function deactivate(...profiles: Profile[]) {
  await db.user.updateMany({
    where: { profiles: { some: { profile: { in: profiles } } } },
    data: { active: false },
  });
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  // The wall clock must not matter: same pinned dates as the recording.
  await db.$executeRaw`UPDATE candidacies SET updated_at = '2026-10-20T00:00:00Z'`;
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL binivol.allow_purge = 'on'");
    await tx.$executeRaw`UPDATE candidacy_events SET at = '2026-10-20T00:00:00Z' WHERE at > '2026-11-07T00:00:00Z'`;
  });
  for (const key of KEYS) {
    const row = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, row.id);
    if (!actor) throw new Error(key);
    actors.set(key, actor);
    keyOf.set(row.id, key);
  }
}, 180_000);

afterEach(async () => {
  await db.user.updateMany({ where: { id: { in: [...keyOf.keys()] } }, data: { active: true } });
  await db.notification.deleteMany();
  await db.automatedMessage.deleteMany();
});

const FORMAT_ALERTS = {
  COMPANION_MISSING: 39,
  COURSE_DUE: 3,
  CORE_INCOMPLETE: 42,
  INACTIVE_REFERENCE: 1,
  MINOR_FORBIDDEN_FUNCTION: 1,
  PREREQUISITE_MISSING: 1,
  RESULT_PENDING: 1,
  TRAINING_EXPIRED: 12,
  TRAINING_EXPIRING: 14,
};
// 17 since « Assistant de formation » is a skill (ADR-091).
const REFERENCE_ALERTS = { REFERENCE_NO_VALIDITY: 17 };
const DIAMANT_ALERTS = { CANDIDACY_FOLLOW_UP_LATE: 1, PROFILE_INCOMPLETE: 2 };
const EVERY_ALERT = {
  ...FORMAT_ALERTS,
  ...REFERENCE_ALERTS,
  B3_DUE: 3,
  CANDIDACY_FOLLOW_UP_LATE: 1,
  FOLLOW_UP_OVERDUE: 1,
  MINOR_NO_PARENTAL_AUTH: 1,
  NIVOL_INVALID: 1,
  PAUSE_RETURN_PASSED: 2,
  PROFILE_INCOMPLETE: 2,
  PURGE_DUE: 1,
};
/** Alerts by rule of each demo account, before the change. */
const MINE: Record<string, Record<string, number>> = {
  topaze: EVERY_ALERT,
  action: FORMAT_ALERTS,
  // Two of the newcomers have neither a TCAU nor a PSE yet.
  laser: { ...FORMAT_ALERTS, CORE_INCOMPLETE: 41 },
  format: { ...FORMAT_ALERTS, ...REFERENCE_ALERTS },
  "format-gp": {
    COMPANION_MISSING: 13,
    CORE_INCOMPLETE: 14,
    MINOR_FORBIDDEN_FUNCTION: 1,
    TRAINING_EXPIRED: 5,
    TRAINING_EXPIRING: 3,
  },
  diamant: DIAMANT_ALERTS,
  "format-diamant": { ...FORMAT_ALERTS, ...REFERENCE_ALERTS, ...DIAMANT_ALERTS },
  // Added with the equal rights: no function, nothing « Pour moi ».
  [NO_FUNCTION]: {},
};

describe("concern in SQL mirrors concernedBy()", () => {
  const TOPICS: PersonTopic[] = ["training", "integration", "admin"];
  let ctx: VisibilityContext;
  let facts: PersonFacts[];

  beforeAll(async () => {
    ctx = { day, newVolunteerMonths: 12 };
    const ids = (await db.person.findMany({ select: { id: true } })).map((p) => p.id);
    facts = [...(await loadPersonFactsMany(db, ids, day)).values()];
  });

  const expected = (keep: (p: PersonFacts) => boolean) =>
    facts
      .filter(keep)
      .map((p) => p.personId)
      .sort();

  it("same people for every topic and function, archived ones included", async () => {
    const { id } = await db.person.findFirstOrThrow({ where: { status: "ACTIVE" } });
    await db.person.update({ where: { id }, data: { archivedAt: new Date() } });
    facts = facts.map((f) => (f.personId === id ? { ...f, archived: true } : f));
    try {
      for (const topic of TOPICS) {
        for (const profile of ALL_PROFILES) {
          const rows = await db.$queryRaw<{ id: string }[]>`
            SELECT p.id FROM persons p WHERE ${topicFunctionSql(topic, profile, ctx)}`;
          expect({ topic, profile, ids: rows.map((r) => r.id).sort() }).toEqual({
            topic,
            profile,
            ids: expected((p) => concernedBy(topic, p).has(profile)),
          });
        }
      }
    } finally {
      await db.person.update({ where: { id }, data: { archivedAt: null } });
      facts = facts.map((f) => (f.personId === id ? { ...f, archived: false } : f));
    }
  });

  it("same people for every account, whatever functions are held", async () => {
    const staffings: ReadonlySet<Profile>[] = [
      new Set(ALL_PROFILES),
      new Set<Profile>(["DIAMANT", "LASER"]),
      new Set<Profile>(),
    ];
    const open = await db.candidacy.findMany({
      where: { closedAt: null },
      orderBy: { id: "asc" },
      select: { id: true, personId: true, ownerId: true },
    });
    const own = open[0];
    if (!own) throw new Error("no open candidacy");
    const owners = new Map(open.map((c) => [c.personId, c.ownerId]));
    owners.set(own.personId, who("laser").userId);
    await setOwner(own.id, who("laser").userId);
    try {
      for (const staffed of staffings) {
        for (const actor of actors.values()) {
          for (const topic of TOPICS) {
            const rows = await db.$queryRaw<{ id: string }[]>`
              SELECT p.id FROM persons p WHERE ${concernsSql(actor, topic, staffed, ctx)}`;
            expect(rows.map((r) => r.id).sort()).toEqual(
              expected((p) => concernsActor(actor, topic, p, staffed, owners.get(p.personId))),
            );
          }
        }
      }
    } finally {
      await setOwner(own.id, own.ownerId);
    }
  });
});

describe("concernedPeople", () => {
  const ctx: VisibilityContext = { day, newVolunteerMonths: 6 };

  it("mirrors concernsActor() on the people who are not archived", async () => {
    const { id: archived } = await db.person.findFirstOrThrow({ where: { status: "ACTIVE" } });
    await db.person.update({ where: { id: archived }, data: { archivedAt: new Date() } });
    const people = await db.person.findMany({
      where: { archivedAt: null },
      select: {
        id: true,
        candidacies: { where: { closedAt: null }, select: { ownerId: true } },
      },
    });
    const facts = await loadPersonFactsMany(
      db,
      people.map((p) => p.id),
      day,
    );
    for (const staffed of [
      await staffedProfiles(db),
      new Set<Profile>(["FORMAT", "DIAMANT"]),
      new Set<Profile>(),
    ])
      for (const key of KEYS) {
        const actor = who(key);
        const found = await concernedPeople(db, actor, staffed, ctx);
        for (const topic of ["training", "integration", "admin"] as const)
          expect([...found[topic]].sort(), `${key} ${topic}`).toEqual(
            people
              .filter((p) =>
                concernsActor(
                  actor,
                  topic,
                  facts.get(p.id) ?? null,
                  staffed,
                  p.candidacies[0]?.ownerId,
                ),
              )
              .map((p) => p.id)
              .sort(),
          );
      }
    await db.person.update({ where: { id: archived }, data: { archivedAt: null } });
  });

  it("a trainee is followed for her training or her integration: one question, not two", async () => {
    const actor = who("format");
    const other = who(NO_FUNCTION);
    // Nobody follows her integration, FORMAT follows her training.
    const staffed = new Set<Profile>(["FORMAT", "DIAMANT"]);
    const mine = await concernedPeople(db, actor, staffed, ctx);
    const theirs = await concernedPeople(db, other, staffed, ctx);
    const outside = [...theirs.integration].filter((id) => mine.training.has(id));
    expect(outside.length).toBeGreaterThan(0);
    for (const id of outside) {
      expect(mine.trainee.has(id)).toBe(true);
      expect(theirs.trainee.has(id)).toBe(false);
    }
  });
});

describe("staffedProfiles", () => {
  it("counts the functions held by an active account only", async () => {
    expect([...(await staffedProfiles(db))].sort()).toEqual([...ALL_PROFILES].sort());
    await deactivate("DIAMANT");
    // FORMAT stays held by its own account.
    expect([...(await staffedProfiles(db))].sort()).toEqual([
      "ACTION",
      "FORMAT",
      "FORMAT_GP",
      "LASER",
      "TOPAZE",
    ]);
  });
});

describe("alerts", () => {
  it.each(KEYS)("%s: « Pour moi » keeps the numbers of before, rule by rule", async (key) => {
    const alerts = await alertsFor(db, who(key), { day, scope: "mine" });
    expect(tally(alerts.map((a) => a.code))).toEqual(MINE[key]);
  });

  it("« Toutes » gives the whole set to everybody, function or not", async () => {
    const reference = await alertsFor(db, who("topaze"), { day, scope: "mine" });
    for (const actor of actors.values()) {
      expect(await alertsFor(db, actor, { day, scope: "all" })).toEqual(reference);
    }
  });

  it("an account without function has an empty « Pour moi »", async () => {
    expect(await alertsFor(db, who(NO_FUNCTION), { day, scope: "mine" })).toEqual([]);
    const page = await formerAlerts(db, who(NO_FUNCTION), {}, day);
    expect(page).toMatchObject({ alerts: [], total: 0 });
  });

  it("an alert that no active account follows reaches everybody", async () => {
    await deactivate("DIAMANT", "TOPAZE");
    const own = { ...FORMAT_ALERTS, ...DIAMANT_ALERTS };
    for (const actor of [who("laser"), who(NO_FUNCTION)]) {
      const codes = tally((await alertsFor(db, actor, { day, scope: "mine" })).map((a) => a.code));
      expect(codes).toMatchObject({
        CANDIDACY_FOLLOW_UP_LATE: 1,
        B3_DUE: 3,
        PURGE_DUE: 1,
        PAUSE_RETURN_PASSED: 2,
        PROFILE_INCOMPLETE: 2,
      });
      // Trainings are still followed by FORMAT: they do not spill over.
      expect(codes.TRAINING_EXPIRED).toBe(
        actor === who(NO_FUNCTION) ? undefined : own.TRAINING_EXPIRED,
      );
      expect(codes.REFERENCE_NO_VALIDITY).toBeUndefined();
    }
  });

  it("the page opens on the number of the home page; old links open « Toutes »", async () => {
    for (const actor of [who("laser"), who("diamant"), who(NO_FUNCTION)]) {
      const home = await alertsFor(db, actor, { day, scope: "mine" });
      const opened = await formerAlerts(db, actor, {}, day);
      expect(opened.total).toBe(home.length);
      expect(opened.alerts).toHaveLength(home.length);
      const old = await formerAlerts(db, actor, { regle: "B3_DUE" }, day);
      expect(old.alerts).toHaveLength(3);
    }
  });

  it("the alerts of given people, « Toutes », are the same for everybody", async () => {
    const personIds = (await db.person.findMany({ select: { id: true } })).map((p) => p.id);
    const reference = await alertsFor(db, who("topaze"), { day, personIds, scope: "all" });
    expect(reference).toHaveLength(148 - 16 + 3 - 5 - 4);
    for (const actor of [who("diamant"), who(NO_FUNCTION)]) {
      expect(await alertsFor(db, actor, { day, personIds, scope: "all" })).toEqual(reference);
    }
  });
});

describe("reminders", () => {
  /** Rule → account → number of reminders, on emptied notifications. */
  async function received(on: string) {
    await db.notification.deleteMany();
    await runReminders(db, d(on));
    const rules = new Map(
      (await db.reminderRule.findMany({ select: { id: true, key: true } })).map((r) => [
        r.id,
        r.key,
      ]),
    );
    const out: Record<string, Record<string, number>> = {};
    for (const n of await db.notification.findMany({ select: { ruleId: true, userId: true } })) {
      const rule = rules.get(n.ruleId ?? "") ?? "?";
      const key = keyOf.get(n.userId) ?? "?";
      const row = (out[rule] ??= {});
      row[key] = (row[key] ?? 0) + 1;
    }
    return out;
  }
  const diamants = (n: number) => ({ diamant: n, "format-diamant": n });
  const formats = (n: number) => ({ format: n, "format-diamant": n });

  /**
   * As before, except PAUSE_RETURN and FOLLOWUP_DUE. Both rules are addressed
   * to DIAMANT alone: when the person is no newcomer, nobody was told. The
   * holders of DIAMANT now are (« WANTED », detailed in the next test).
   */
  const EXPECTED: Record<string, Record<string, Record<string, number>>> = {
    "2026-11-06": {
      CANDIDACY_IDLE: diamants(7),
      DOSSIER_UNSIGNED: diamants(1),
      PERSON_INACTIVE: { topaze: 20 },
      TRAINING_EXPIRING: { action: 1, laser: 1, ...formats(14) },
      FOLLOWUP_DUE: diamants(2), // WANTED: 0 before
      PAUSE_RETURN: diamants(2), // WANTED: 0 before
    },
    "2026-12-01": {
      CANDIDACY_IDLE: diamants(8),
      DOSSIER_UNSIGNED: diamants(2),
      PERSON_INACTIVE: { topaze: 20 },
      TRAINING_EXPIRING: { action: 1, laser: 1, ...formats(16) },
      FOLLOWUP_DUE: diamants(4), // WANTED: 1 before
      PAUSE_RETURN: diamants(2), // WANTED: 0 before
    },
    "2026-12-31": {
      CANDIDACY_IDLE: diamants(8),
      DOSSIER_UNSIGNED: diamants(2),
      PERSON_INACTIVE: { topaze: 21 },
      GREETINGS_REVIEW: { topaze: 1 },
      TRAINING_EXPIRING: formats(14),
      FOLLOWUP_DUE: diamants(7), // WANTED: 2 before
      PAUSE_RETURN: diamants(2), // WANTED: 0 before
    },
    "2027-01-04": {
      B3_ANNUAL: { topaze: 4 },
      CANDIDACY_IDLE: diamants(8),
      DOSSIER_UNSIGNED: diamants(2),
      PERSON_INACTIVE: { topaze: 21 },
      FOLLOWUP_DUE: diamants(7), // WANTED: 2 before
      PAUSE_RETURN: diamants(2), // WANTED: 0 before
    },
  };

  it.each(Object.keys(EXPECTED))("%s: same recipients as before for each rule", async (on) => {
    expect(await received(on)).toEqual(EXPECTED[on]);
  });

  it("the only new reminders are about people outside the DIAMANT scope", async () => {
    const PAUSES = ["PAUSE_RETURN P-00002", "PAUSE_RETURN P-00003"];
    const LATE = "FOLLOWUP_DUE P-00026";
    const ON_THE_DAY = "FOLLOWUP_DUE P-00031";
    const TWO_DAYS_LATER = "FOLLOWUP_DUE P-00043";
    const DECEMBER = [
      LATE,
      "FOLLOWUP_DUE P-00029",
      "FOLLOWUP_DUE P-00030",
      ON_THE_DAY,
      TWO_DAYS_LATER,
      ...PAUSES,
    ];
    const WANTED: Record<string, string[]> = {
      "2026-11-06": [LATE, ON_THE_DAY, ...PAUSES],
      "2026-12-01": [LATE, ON_THE_DAY, TWO_DAYS_LATER, ...PAUSES],
      "2026-12-31": DECEMBER,
      "2027-01-04": DECEMBER,
    };
    for (const [on, wanted] of Object.entries(WANTED)) {
      await received(on);
      const notes = await db.notification.findMany({
        where: { userId: who("diamant").userId },
        select: { personId: true, rule: { select: { key: true } }, person: true },
      });
      const facts = await loadPersonFactsMany(
        db,
        notes.map((n) => n.personId ?? ""),
        d(on),
      );
      const outside = notes
        .filter((n) => !facts.get(n.personId ?? "")?.inDiamantScope)
        .map((n) => `${n.rule?.key ?? "?"} ${n.person?.ref ?? "?"}`);
      expect(outside.sort(), on).toEqual(wanted);
    }
  });

  it("nobody holds DIAMANT any more: its reminders reach every active account", async () => {
    await deactivate("DIAMANT");
    const result = await received("2026-11-06");
    const everybody = (n: number) =>
      Object.fromEntries(
        ["topaze", "action", "laser", "format", "format-gp", NO_FUNCTION].map((k) => [k, n]),
      );
    expect(result.CANDIDACY_IDLE).toEqual(everybody(7));
    expect(result.PAUSE_RETURN).toEqual(everybody(2));
    expect(result.PERSON_INACTIVE).toEqual({ topaze: 20 });
  });

  it("what was already received is never sent again, nor twice to the same account", async () => {
    await runReminders(db, day);
    const before = await db.notification.findMany();
    // A reminder received before this change, by its stable key.
    await db.notification.updateMany({ data: { readAt: day } });
    expect(await runReminders(db, day)).toBe(0);
    const after = await db.notification.findMany();
    expect(after).toHaveLength(before.length);
    expect(after.every((n) => n.readAt !== null)).toBe(true);
    const keys = after.map((n) => `${n.userId}|${n.title}|${n.href ?? ""}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("a point that is moved reminds again, once; one notified under the old key does not", async () => {
    await db.notification.deleteMany();
    const about = async (id: string) =>
      (
        await db.notification.findMany({
          where: { dedupeKey: { startsWith: `FOLLOWUP_DUE:${id}` }, userId: who("diamant").userId },
          orderBy: { createdAt: "asc" },
        })
      ).map((n) => n.body);
    await runReminders(db, day);
    const some = await db.notification.findFirstOrThrow({
      where: { rule: { key: "FOLLOWUP_DUE" } },
    });
    const id = some.dedupeKey.split(":")[1] ?? "";
    const point = await db.followUp.findUniqueOrThrow({ where: { id } });
    const [firstBody] = await about(id);
    // As the previous version stored it: no date in the key.
    await db.notification.updateMany({
      where: { dedupeKey: some.dedupeKey },
      data: { dedupeKey: `FOLLOWUP_DUE:${id}` },
    });
    try {
      await runReminders(db, day);
      expect(await about(id)).toEqual([firstBody]);
      await db.followUp.update({ where: { id }, data: { scheduledAt: d("2026-11-05") } });
      await runReminders(db, day);
      await runReminders(db, day);
      expect(await about(id)).toEqual([firstBody, "Prévu le 05/11/2026."]);
    } finally {
      await db.followUp.update({ where: { id }, data: { scheduledAt: point.scheduledAt } });
    }
  });

  it("each reminder opens the place of the person page where she is looked after", async () => {
    await db.notification.deleteMany();
    for (const on of ["2026-11-06", "2026-12-01", "2027-01-05"]) await runReminders(db, d(on));
    const rows = await db.notification.findMany({
      where: { personId: { not: null } },
      select: {
        href: true,
        person: { select: { ref: true } },
        rule: { select: { trigger: true } },
      },
    });
    const places = {
      CANDIDACY_IDLE: "arrivee",
      DOSSIER_UNSIGNED: "arrivee",
      TRAINING_EXPIRING: "formations",
      FOLLOWUP_DUE: "suivi",
      B3_ANNUAL: "suivi",
      PERSON_INACTIVE: undefined,
      PAUSE_RETURN: undefined,
      GREETINGS_REVIEW: undefined,
    } as const;
    const seen = new Set<string>();
    for (const { href, person, rule } of rows) {
      if (!person || !rule) throw new Error("notification without person or rule");
      seen.add(rule.trigger);
      expect(href, rule.trigger).toBe(personHref(person.ref, places[rule.trigger]));
    }
    expect([...seen]).toEqual(
      expect.arrayContaining(["CANDIDACY_IDLE", "TRAINING_EXPIRING", "FOLLOWUP_DUE", "B3_ANNUAL"]),
    );
  });
});

describe("the owner of an open candidacy, whatever her function", () => {
  let late: { id: string; personId: string; ownerId: string | null };

  /** Gives the late candidacy of the demo data to an account. */
  const giveTo = (key: string) => setOwner(late.id, who(key).userId);
  const aboutHer = async (key: string) =>
    (await alertsFor(db, who(key), { day, scope: "mine" })).filter(
      (a) => a.personId === late.personId,
    );
  /** Accounts told in December that nothing happens on it, one entry per notification. */
  async function told() {
    await db.notification.deleteMany();
    await runReminders(db, d("2026-12-01"));
    const rows = await db.notification.findMany({
      where: { personId: late.personId, rule: { key: "CANDIDACY_IDLE" } },
      select: { userId: true },
    });
    return rows.map((n) => keyOf.get(n.userId)).sort();
  }

  beforeAll(async () => {
    const alert = (await alertsFor(db, who("topaze"), { day, scope: "mine" })).find(
      (a) => a.code === "CANDIDACY_FOLLOW_UP_LATE",
    );
    late = await db.candidacy.findFirstOrThrow({
      where: { personId: alert?.personId ?? "", closedAt: null },
      select: { id: true, personId: true, ownerId: true },
    });
  });
  afterEach(async () => {
    await setOwner(late.id, late.ownerId);
  });

  it("sees its alerts « Pour moi »: « Mes candidats » is never empty while one is overdue", async () => {
    expect(await aboutHer("laser")).toEqual([]);
    await giveTo("laser");
    expect((await aboutHer("laser")).map((a) => a.code)).toContain("CANDIDACY_FOLLOW_UP_LATE");
    // Only the integration of her candidate: nothing of the other topics.
    expect((await aboutHer("laser")).every((a) => a.topic === "integration")).toBe(true);
    const page = await formerAlerts(db, who("laser"), { responsable: "moi" }, day);
    expect(page.alerts.map((a) => a.code)).toContain("CANDIDACY_FOLLOW_UP_LATE");
    // The function that follows the candidate still sees them.
    expect((await aboutHer("diamant")).map((a) => a.code)).toContain("CANDIDACY_FOLLOW_UP_LATE");
  });

  it("is told by the reminders in addition to DIAMANT, never twice", async () => {
    const idle = await told();
    expect(idle).toEqual(["diamant", "format-diamant"]);
    await giveTo(NO_FUNCTION);
    expect(await told()).toEqual(["diamant", "format-diamant", NO_FUNCTION]);
    await giveTo("format-diamant");
    expect(await told()).toEqual(["diamant", "format-diamant"]);
  });

  it("inactive, she receives nothing, and the fallback still applies", async () => {
    await giveTo("laser");
    await deactivate("LASER");
    expect(await told()).toEqual(["diamant", "format-diamant"]);
    await deactivate("DIAMANT");
    expect(await told()).toEqual(["action", "format", "format-gp", NO_FUNCTION, "topaze"]);
  });

  it("no longer follows a closed candidacy", async () => {
    await giveTo("laser");
    const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: late.id } });
    await db.$executeRaw`
      UPDATE candidacies SET stage = 'ABANDONED', abandon_reason = 'OTHER', closed_at = ${day}
      WHERE id = ${late.id}`;
    try {
      expect(await aboutHer("laser")).toEqual([]);
    } finally {
      await db.$executeRaw`
        UPDATE candidacies SET stage = ${stage}::"CandidacyStage", abandon_reason = NULL, closed_at = NULL
        WHERE id = ${late.id}`;
    }
  });
});

describe("changes of functions", () => {
  const sent = async () =>
    (await db.notification.findMany()).map((n) => `${n.userId}|${n.dedupeKey}`);

  it("DIAMANT deactivated after a first sending: the others are told once, nobody twice", async () => {
    await runReminders(db, day);
    const first = await sent();
    await deactivate("DIAMANT");
    // The reminders of DIAMANT now reach everybody: new for them, once.
    expect(await runReminders(db, day)).toBeGreaterThan(0);
    const second = await sent();
    expect(new Set(second).size).toBe(second.length);
    expect(second).toEqual(expect.arrayContaining(first));
    // The deactivated accounts receive nothing more.
    const of = (keys: string[], key: string) =>
      keys.filter((k) => k.startsWith(`${who(key).userId}|`)).length;
    expect(of(second, "diamant")).toBe(of(first, "diamant"));
    expect(of(second, "laser")).toBeGreaterThan(of(first, "laser"));
    expect(await runReminders(db, day)).toBe(0);
    expect((await sent()).sort()).toEqual(second.sort());
  });

  it("an account holding TOPAZE and DIAMANT receives the sum of both, each thing once", async () => {
    const both = await db.user.create({
      data: {
        name: "Eden Démo",
        email: "demo.topaze-diamant@binivol.test",
        active: true,
        profiles: { create: [{ profile: "TOPAZE" }, { profile: "DIAMANT" }] },
      },
    });
    try {
      const actor = await loadActor(db, both.id);
      if (!actor) throw new Error("actor");
      const alerts = await alertsFor(db, actor, { day, scope: "mine" });
      expect(tally(alerts.map((a) => a.code))).toEqual(EVERY_ALERT);
      await runReminders(db, day);
      const keysOf = async (userId: string) =>
        (await db.notification.findMany({ where: { userId } })).map((n) => n.dedupeKey).sort();
      const mine = await keysOf(both.id);
      expect(new Set(mine).size).toBe(mine.length);
      expect(mine).toEqual(
        [
          ...new Set([
            ...(await keysOf(who("topaze").userId)),
            ...(await keysOf(who("diamant").userId)),
          ]),
        ].sort(),
      );
    } finally {
      await db.notification.deleteMany();
      await db.user.delete({ where: { id: both.id } });
    }
  });
});

describe("listUnheldFunctions", () => {
  it("nothing while every function is held; follows the active accounts and rules", async () => {
    expect(await listUnheldFunctions(db)).toEqual([]);
    await deactivate("DIAMANT");
    expect(await listUnheldFunctions(db)).toEqual([
      { profile: "DIAMANT", alerts: false, reminders: true },
    ]);
    await deactivate("TOPAZE");
    expect((await listUnheldFunctions(db)).map((f) => f.profile)).toEqual(["TOPAZE", "DIAMANT"]);
  });
});

describe("purge notice", () => {
  const told = async () =>
    (await db.notification.findMany({ where: { dedupeKey: { startsWith: "PURGE_PENDING:" } } }))
      .map((n) => keyOf.get(n.userId))
      .sort();

  it("TOPAZE as before, once; every active account when nobody holds TOPAZE", async () => {
    await runPurge(db, storage, day);
    await runPurge(db, storage, day);
    expect(await told()).toEqual(["topaze"]);
    await db.notification.deleteMany();
    await deactivate("TOPAZE");
    await runPurge(db, storage, day);
    expect(await told()).toEqual(KEYS.filter((k) => k !== "topaze").sort());
  });
});

describe("digest", () => {
  it("same alerts as before for each account, sent once", async () => {
    const due = d("2026-12-01");
    const totals: Record<string, number> = {};
    for (const key of KEYS) {
      totals[key] = (await alertsFor(db, who(key), { day: due, scope: "mine" })).length;
    }
    expect(totals).toEqual({
      topaze: 164,
      action: 128,
      laser: 124,
      format: 145,
      "format-gp": 40,
      diamant: 8,
      "format-diamant": 153,
      [NO_FUNCTION]: 0,
    });
    await db.outboundMail.deleteMany();
    expect(await runDigest(db, day)).toBe(0);
    // The log driver writes them down, none leaves: 0 sent. Run twice, written once.
    expect(await runDigest(db, due)).toBe(0);
    expect(await runDigest(db, due)).toBe(0);
    const mails = await db.outboundMail.findMany();
    expect(mails).toHaveLength(7);
    const mailOf = (key: string) => mails.find((m) => m.to === who(key).email);
    // No alert, no mail: the account without function receives none.
    expect(mailOf(NO_FUNCTION)).toBeUndefined();
    for (const key of KEYS.filter((k) => k !== NO_FUNCTION)) {
      expect(mailOf(key)?.subject, key).toBe(
        `Binivole : ${String(totals[key])} alertes à regarder`,
      );
    }
    // LASER receives no line about a candidate, DIAMANT does.
    const candidates = await db.person.findMany({ where: { status: "CANDIDATE" } });
    const named = (key: string) => {
      const text = openMail(mailOf(key)?.payload ?? "")?.text ?? "";
      expect(text).toContain("alertes pour toi");
      return candidates.filter((c) => text.includes(`${c.firstName} ${c.lastName}`)).length;
    };
    expect(named("diamant")).toBeGreaterThan(0);
    expect(named("laser")).toBe(0);
    const lines = await alertsFor(db, who("laser"), { day: due, scope: "mine" });
    expect(lines.some((a) => candidates.some((c) => c.id === a.personId))).toBe(false);
  });
});
