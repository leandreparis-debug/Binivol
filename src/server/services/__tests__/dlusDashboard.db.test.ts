import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";
import { DEFAULT_INDICATORS } from "@/lib/indicators";
import { loadActor } from "@/server/auth/loadActor";
import { can } from "@/server/policy/can";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { candidacyBoard } from "@/server/services/candidacies";
import { directoryQuerySchema, listDirectory } from "@/server/services/directory";
import {
  dlusDashboard,
  listRecentEnrolments,
  previewIndicators,
} from "@/server/services/dlusDashboard";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};
const who = (key: string): Actor => {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
};

/** Every id of the directory filtered on an indicator (all pages). */
async function directoryIds(actor: Actor, key: string): Promise<{ ids: string[]; total: number }> {
  const query = directoryQuerySchema.parse({ indicateur: key });
  const page = await listDirectory(db, actor, query, { day, pageSize: 500 });
  return { ids: page.rows.map((r) => r.id), total: page.total };
}

const personOf = async (recordId: string) =>
  (await db.trainingRecord.findUniqueOrThrow({ where: { id: recordId } })).personId;

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const user of USERS) {
    const row = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(user.key) } });
    const actor = await loadActor(db, row.id);
    if (!actor) throw new Error(user.key);
    actors[user.key] = actor;
  }
}, 180_000);

describe("DLUS dashboard: operational strength", () => {
  it("every default indicator is non-zero on the demo seed, and equals the directory filter", async () => {
    const dash = await dlusDashboard(db, who("topaze"), { day });
    expect(dash.indicators.map((i) => i.key)).toEqual(DEFAULT_INDICATORS.map((i) => i.key));
    for (const ind of dash.indicators) {
      expect(ind.value, ind.key).toBeGreaterThan(0);
      const listed = await directoryIds(who("topaze"), ind.key);
      expect(listed.total, ind.key).toBe(ind.value);
      expect(listed.ids.length, ind.key).toBe(ind.value);
      expect(ind.href).toBe(`/benevoles?indicateur=${ind.key}`);
    }
  });

  it("edge cases: TCAU + expired PSE is a bénur; GQS + IPS counted once; valid PSE registered to PSE is a trainee", async () => {
    const benurs = (await directoryIds(who("topaze"), "BENURS")).ids;
    expect(benurs).toContain(await personOf("seed_tr_dash_b1_tcau"));
    const initiators = (await directoryIds(who("topaze"), "INITIATEURS_GQS_IPS")).ids;
    const both = await personOf("seed_tr_dash_gqs");
    expect(initiators.filter((id) => id === both)).toHaveLength(1);
    expect(new Set(initiators).size).toBe(initiators.length);
    const trainees = (await directoryIds(who("topaze"), "STAGIAIRES_SECOURS")).ids;
    const pseTrainee = await personOf("seed_tr_dash_pse_reg");
    expect(trainees).toContain(pseTrainee);
    // ... who also counts as a « secouriste » (her PSE is valid).
    expect((await directoryIds(who("topaze"), "SECOURISTES")).ids).toContain(pseTrainee);
    const dash = await dlusDashboard(db, who("topaze"), { day });
    expect(dash.indicators.find((i) => i.key === "SECOURISTES")?.expiring?.value).toBeGreaterThan(
      0,
    );
  });

  it("invariant under visibleSql: a profile counts exactly the people it may see", async () => {
    const all = await directoryIds(who("topaze"), "SECOURISTES");
    const facts = await loadPersonFactsMany(db, all.ids, day);
    const action = who("action");
    const expected = all.ids.filter((id) => {
      const f = facts.get(id);
      return f !== undefined && can(action, "person.directory.read", { person: f }).allowed;
    });
    const [preview] = await previewIndicators(
      db,
      { ...action, profiles: new Set([...action.profiles, "TOPAZE"]) },
      DEFAULT_INDICATORS.slice(0, 1),
      day,
    );
    expect(preview?.value).toBe(all.total);
    expect((await directoryIds(action, "SECOURISTES")).total).toBe(expected.length);
  });

  it("a modified setting is taken into account (preview, then saved)", async () => {
    const custom = [
      {
        key: "TRONC",
        label: "Tronc commun urgence",
        kind: "valid",
        required: ["TCAU"],
        excluded: [],
      },
    ];
    const [preview] = await previewIndicators(db, who("topaze"), custom as never, day);
    await db.setting.upsert({
      where: { key: "DASHBOARD_INDICATORS" },
      update: { value: custom },
      create: { key: "DASHBOARD_INDICATORS", value: custom },
    });
    const dash = await dlusDashboard(db, who("topaze"), { day });
    expect(dash.indicators.map((i) => [i.key, i.value])).toEqual([["TRONC", preview?.value]]);
    expect((await directoryIds(who("topaze"), "TRONC")).total).toBe(preview?.value);
    await db.setting.update({
      where: { key: "DASHBOARD_INDICATORS" },
      data: { value: DEFAULT_INDICATORS as never },
    });
  });

  it("gives the same figures to every account", async () => {
    const reference = await dlusDashboard(db, who("topaze"), { day });
    expect(await dlusDashboard(db, who("diamant"), { day })).toEqual(reference);
    const noFunction: Actor = { ...who("diamant"), profiles: new Set() };
    expect(await dlusDashboard(db, noFunction, { day })).toEqual(reference);
  });
});

describe("the latest enrolments", () => {
  it("lists the 10 latest enrolments, newest first, without sensitive data", async () => {
    const enrolments = await listRecentEnrolments(db, who("topaze"), 10);
    expect(enrolments.length).toBe(10);
    const times = enrolments.map((e) => e.at.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(Object.keys(enrolments[0] ?? {}).sort()).toEqual(
      ["at", "id", "person", "sessionDate", "status", "training"].sort(),
    );
  });

  it("leaves out the requests and the lines of a cancelled date", async () => {
    const list = async () => (await listRecentEnrolments(db, who("topaze"), 1000)).map((e) => e.id);
    const lines = await db.trainingRecord.findMany({
      where: { result: "REGISTERED", cancelledAt: null, person: { archivedAt: null } },
      select: { id: true, sessionId: true },
    });
    expect(await db.trainingWish.count({ where: { status: "WAITLISTED" } })).toBeGreaterThan(0);
    expect((await list()).sort()).toEqual(lines.map((l) => l.id).sort());

    // As the old version left it: the date is cancelled, its lines are not.
    const id = lines.find((l) => l.sessionId)?.sessionId ?? "";
    await db.trainingSession.update({ where: { id }, data: { cancelledAt: day } });
    try {
      const kept = lines.filter((l) => l.sessionId !== id).map((l) => l.id);
      expect(kept.length).toBeLessThan(lines.length);
      expect((await list()).sort()).toEqual(kept.sort());
    } finally {
      await db.trainingSession.update({ where: { id }, data: { cancelledAt: null } });
    }
  });
});

describe("DLUS dashboard: arrivals and candidates", () => {
  it("arrivals: 12 months, the current one marked, funnel of every open stage, cohorts", async () => {
    const dash = await dlusDashboard(db, who("topaze"), { day, period: "annee" });
    expect(dash.flows.months).toHaveLength(12);
    expect(dash.flows.months.filter((m) => m.current)).toHaveLength(1);
    expect(dash.integration.funnel.map((f) => f.href)[0]).toBe(
      "/parcours/candidats?responsable=tous&etape=FIRST_CONTACT",
    );
    const entered = await db.person.count({
      where: {
        entryDate: { gte: new Date("2026-01-01T00:00:00Z"), lte: day },
        status: { not: "CANDIDATE" },
      },
    });
    expect(dash.flows.arrivals.value).toBe(entered);
    expect(dash.flows.byActivity.reduce((s, a) => s + a.value, 0)).toBe(entered);
    expect(dash.retention.cohorts.length).toBe(8);
  });

  it("each stage of the funnel counts the candidates its link lists", async () => {
    const dash = await dlusDashboard(db, who("topaze"), { day });
    expect(dash.integration.funnel.some((f) => f.value > 0)).toBe(true);
    for (const { stage, value, href } of dash.integration.funnel) {
      const query = new URL(href, "http://localhost").searchParams;
      expect(query.get("etape")).toBe(stage);
      const board = await candidacyBoard(
        db,
        who("topaze"),
        {
          owner: query.get("responsable") === "tous" ? "all" : "me",
          overdueOnly: false,
          source: null,
          showAbandoned: false,
          gaiaOnly: false,
        },
        day,
      );
      expect(board.cards.filter((c) => c.stage === stage).length, stage).toBe(value);
    }
  });
});
