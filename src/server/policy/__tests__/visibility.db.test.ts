import { beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { PolicyAction } from "@/lib/actions";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { can, evaluate, personPageAccess, relevesOf } from "@/server/policy/can";
import { loadPersonFacts, loadPersonFactsMany } from "@/server/policy/facts";
import { ALL_PROFILES, type ActionRule } from "@/server/policy/matrix";
import type { Actor, PersonFacts } from "@/server/policy/types";
import {
  personPageSql,
  relevesOfSql,
  ruleSql,
  visibleSql,
  type VisibilityContext,
} from "@/server/policy/visibility";
import { numericSettings } from "@/server/settings";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
let ctx: VisibilityContext;
let facts: Map<string, PersonFacts>;
const actors = new Map<string, Actor>();

/** The actions on a person alone, written out: a list taken from the matrix would follow its mistakes. */
const PERSON_ACTIONS: PolicyAction[] = [
  "person.directory.read",
  "person.full.read",
  "person.sensitive.read",
  "person.update",
  "person.status.change",
  "b3.manage",
  "person.return",
  "person.nivol.correct",
  "training.read",
  "training.write",
  "trainingWish.manage",
  "appointment.read",
  "candidacy.manage",
  "candidacy.finalize.undo",
  "dossier.manage",
  "mentorship.manage",
  "followUp.manage",
  "document.read",
  "document.upload",
  "document.archived.read",
  "alert.training.read",
  "alert.integration.read",
  "alert.admin.read",
  "person.gdprExport",
];

/** The demo accounts, and one active account without any function. */
const NO_FUNCTION = "sans-fonction";
const KEYS = [...USERS.map((u) => u.key), NO_FUNCTION];

beforeAll(async () => {
  await seedDemo(db, { today: day });
  // The seed has no archived person: archive an active volunteer and a candidate.
  const [active, candidate] = await Promise.all([
    db.person.findFirstOrThrow({ where: { status: "ACTIVE" }, orderBy: { ref: "desc" } }),
    db.person.findFirstOrThrow({ where: { status: "CANDIDATE" }, orderBy: { ref: "desc" } }),
  ]);
  await db.person.updateMany({
    where: { id: { in: [active.id, candidate.id] } },
    data: { archivedAt: new Date() },
  });
  ctx = { day, newVolunteerMonths: (await numericSettings(db)).newVolunteerMonths };
  const ids = (await db.person.findMany({ select: { id: true } })).map((p) => p.id);
  facts = await loadPersonFactsMany(db, ids, day);
  for (const user of USERS) {
    const row = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(user.key) } });
    const actor = await loadActor(db, row.id);
    if (!actor) throw new Error(`no actor for ${user.key}`);
    actors.set(user.key, actor);
  }
  const bare = await db.user.create({
    data: { name: "Charlie Démo", email: "demo.sans-fonction@binivol.test", active: true },
  });
  // Built here: the actor of an active account without any function.
  actors.set(NO_FUNCTION, {
    userId: bare.id,
    name: bare.name,
    email: bare.email,
    profiles: new Set(),
  });
}, 180_000);

async function idsWhere(where: Prisma.Sql): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT p.id FROM persons p WHERE ${where} ORDER BY p.id`,
  );
  return rows.map((r) => r.id);
}

const sqlVisible = (actor: Actor, action: PolicyAction) => idsWhere(visibleSql(actor, action, ctx));

const factIds = (keep: (person: PersonFacts) => boolean) =>
  [...facts.values()]
    .filter(keep)
    .map((p) => p.personId)
    .sort();

function canVisible(actor: Actor, action: PolicyAction): string[] {
  return factIds((person) => can(actor, action, { person }).allowed);
}

describe("visibility in SQL mirrors can()", () => {
  it("batch facts equal the facts loaded one by one", async () => {
    for (const [id, batch] of facts) {
      expect(await loadPersonFacts(db, id, day)).toEqual(batch);
    }
  });

  it.each(KEYS)("%s: same people as can() for every action on a person", async (key) => {
    const actor = actors.get(key);
    if (!actor) throw new Error(key);
    for (const action of PERSON_ACTIONS) {
      const expected = canVisible(actor, action);
      expect({ action, ids: await sqlVisible(actor, action) }).toEqual({
        action,
        ids: expected,
      });
    }
  });

  it.each(KEYS)(
    "%s: the person page opens (full or reduced) for the same people as personPageAccess()",
    async (key) => {
      const actor = actors.get(key);
      if (!actor) throw new Error(key);
      expect(await idsWhere(personPageSql(actor, ctx))).toEqual(
        factIds((person) => personPageAccess(actor, person) !== null),
      );
    },
  );

  it("everybody sees everybody: 62 people, candidates and archived ones included", async () => {
    // 62 people, 8 candidates, 2 archived (one of them a candidate).
    expect(facts.size).toBe(62);
    const all = factIds(() => true);
    for (const key of KEYS) {
      const actor = actors.get(key);
      if (!actor) throw new Error(key);
      for (const action of PERSON_ACTIONS) {
        expect(await sqlVisible(actor, action), `${key} ${action}`).toEqual(all);
      }
    }
  });

  it.each(ALL_PROFILES)("%s: relevesOfSql() returns the people of relevesOf()", async (profile) => {
    expect(await idsWhere(relevesOfSql(profile, ctx))).toEqual(
      factIds((person) => relevesOf(person, profile)),
    );
  });

  it("a restriction put back in a rule applies in SQL as in evaluate()", async () => {
    const rule: ActionRule = {
      target: "person",
      grants: [{ profiles: ["DIAMANT", "LASER"], when: "inScope" }],
    };
    const seen: Record<string, number> = {};
    for (const key of KEYS) {
      const actor = actors.get(key);
      if (!actor) throw new Error(key);
      const ids = await idsWhere(ruleSql(rule, actor, ctx));
      expect(ids, key).toEqual(factIds((person) => evaluate(rule, actor, { person })));
      seen[key] = ids.length;
    }
    expect(seen).toMatchObject({ topaze: 0, action: 0, format: 0, [NO_FUNCTION]: 0 });
    expect(seen.diamant).toBeGreaterThan(0);
    expect(seen.laser).toBeGreaterThan(0);
    expect(seen.diamant).toBeLessThan(62);
  });

  it("refuses an action that does not target a person", () => {
    const actor = actors.get("topaze");
    if (!actor) throw new Error("topaze");
    expect(() => visibleSql(actor, "user.manage", ctx)).toThrow(/ne porte pas sur une personne/);
  });
});
