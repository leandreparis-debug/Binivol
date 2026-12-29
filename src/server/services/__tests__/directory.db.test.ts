import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { isMinorOn } from "@/lib/age";
import { loadActor } from "@/server/auth/loadActor";
import { createDb } from "@/server/db";
import { can } from "@/server/policy/can";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import {
  listDirectory,
  parseDirectoryQuery,
  type DirectoryQuery,
  type DirectoryRow,
} from "@/server/services/directory";
import { directoryExport, matrixExport } from "@/server/services/exports";
import { lookupPerson } from "@/server/services/personProfile";
import { findTeam } from "@/server/services/trainings";
import { qualificationsOf } from "@/server/trainingSummary";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
const actors: Record<string, Actor> = {};
const query = (params: Record<string, string> = {}): DirectoryQuery => parseDirectoryQuery(params);

async function actorFor(key: string): Promise<Actor> {
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
  const actor = await loadActor(db, user.id);
  if (!actor) throw new Error(key);
  return actor;
}

/** Every page of a query, following the cursor. */
async function allRows(actor: Actor, q: DirectoryQuery, pageSize = 7): Promise<DirectoryRow[]> {
  const rows: DirectoryRow[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 50; i += 1) {
    // The cursor goes through the URL parser, like the « Page suivante » link.
    const apres = cursor ? parseDirectoryQuery({ apres: cursor }).apres : null;
    expect(apres).toBe(cursor);
    const page = await listDirectory(db, actor, { ...q, apres }, { day, pageSize });
    rows.push(...page.rows);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return rows;
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

/** Oracle: the people `actor` may see in the directory, by `can()`, with default statuses. */
async function expectedVisible(actor: Actor, statuses = ["ACTIVE", "PAUSED", "SUSPENDED"]) {
  const people = await db.person.findMany({
    where: { status: { in: statuses as never[] }, archivedAt: null },
    select: { id: true },
  });
  const facts = await loadPersonFactsMany(
    db,
    people.map((p) => p.id),
    day,
  );
  return [...facts.values()]
    .filter((person) => can(actor, "person.directory.read", { person }).allowed)
    .map((f) => f.personId)
    .sort();
}

function who(key: string): Actor {
  const actor = actors[key];
  if (!actor) throw new Error(`no actor ${key}`);
  return actor;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "action", "laser", "format", "format-gp", "diamant"]) {
    actors[key] = await actorFor(key);
  }
}, 180_000);

const topaze = () => who("topaze");

describe("directory: visibility, count and pagination", () => {
  it.each(["topaze", "action", "laser", "format", "format-gp", "diamant"])(
    "%s sees exactly the people allowed by can(), and the count matches",
    async (key) => {
      const actor = who(key);
      const first = await listDirectory(db, actor, query(), { day });
      const rows = await allRows(actor, query());
      const expected = await expectedVisible(actor);
      expect(ids(rows)).toEqual(expected);
      expect(first.total).toBe(expected.length);
    },
  );

  it("paginates by cursor without duplicate nor gap, in name order", async () => {
    const rows = await allRows(
      topaze(),
      query({ statut: "CANDIDATE,ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT" }),
      7,
    );
    expect(rows).toHaveLength(62);
    expect(new Set(rows.map((r) => r.id)).size).toBe(62);
    const names = rows.map((r) =>
      r.lastName
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase(),
    );
    expect([...names].sort((a, b) => a.localeCompare(b, "en"))).toEqual(
      names.slice().sort((a, b) => a.localeCompare(b, "en")),
    );
  });

  it("shows the same people to every account, candidates included", async () => {
    const statuses = query({ statut: "CANDIDATE,ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT" });
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    for (const actor of [...Object.values(actors), noFunction]) {
      const page = await listDirectory(db, actor, statuses, { day });
      expect(page.total).toBe(62);
      const candidates = await listDirectory(db, actor, query({ statut: "CANDIDATE" }), { day });
      expect(candidates.total).toBe(8);
    }
  });

  it("links every line to the person page and shows the trainings, for every account", async () => {
    const statuses = query({ statut: "CANDIDATE,ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT" });
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    for (const actor of [...Object.values(actors), noFunction]) {
      const rows = await allRows(actor, statuses, 30);
      expect(rows).toHaveLength(62);
      expect(rows.every((r) => r.canOpen && r.training !== null)).toBe(true);
    }
  });
});

describe("directory: search and filters", () => {
  it("searches without accents nor case, on names and NIVOL (spaces allowed)", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", nivol: { not: null } },
      orderBy: { ref: "asc" },
    });
    const accentless = person.lastName
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toUpperCase();
    const byName = await allRows(topaze(), query({ q: accentless }));
    expect(byName.map((r) => r.id)).toContain(person.id);
    const nivol = person.nivol ?? "";
    const spaced = `${nivol.slice(0, 3)} ${nivol.slice(3, 7)} ${nivol.slice(7).toLowerCase()}`;
    const byNivol = await allRows(topaze(), query({ q: spaced }));
    expect(byNivol.map((r) => r.id)).toEqual([person.id]);
    const both = await allRows(topaze(), query({ q: `${person.firstName} ${person.lastName}` }));
    expect(both.map((r) => r.id)).toContain(person.id);
  });

  it("combines statuses", async () => {
    const rows = await allRows(topaze(), query({ statut: "LEFT,INACTIVE" }));
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["LEFT", "INACTIVE"]));
    expect(rows).toHaveLength(
      await db.person.count({ where: { status: { in: ["LEFT", "INACTIVE"] } } }),
    );
  });

  it("filters by perimeter like perimetersOf", async () => {
    const rows = await allRows(topaze(), query({ perimetre: "FORMAT_GP" }));
    const all = await db.person.findMany({
      where: { status: { in: ["ACTIVE", "PAUSED", "SUSPENDED"] } },
      select: { id: true },
    });
    const facts = await loadPersonFactsMany(
      db,
      all.map((p) => p.id),
      day,
    );
    const expected = [...facts.values()]
      .filter((f) => f.perimeters.has("FORMAT_GP"))
      .map((f) => f.personId)
      .sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(ids(rows)).toEqual(expected);
  });

  it("filters by a valid qualification, and by deadline (soon, expired) like qualificationsOf", async () => {
    const records = await db.trainingRecord.findMany({
      where: {
        result: "PASSED",
        cancelledAt: null,
        person: { status: { in: ["ACTIVE", "PAUSED", "SUSPENDED"] } },
      },
      include: { reference: true },
    });
    const byPerson = new Map<string, typeof records>();
    for (const r of records) byPerson.set(r.personId, [...(byPerson.get(r.personId) ?? []), r]);
    const states = new Map(
      [...byPerson].map(([id, list]) => [
        id,
        qualificationsOf(
          list.map((r) => ({ ...r, ...r.reference, referenceId: r.referenceId })),
          day,
          60,
        ),
      ]),
    );
    const pick = (fn: (s: ReturnType<typeof qualificationsOf>) => boolean) =>
      [...states]
        .filter(([, s]) => fn(s))
        .map(([id]) => id)
        .sort();

    const pse = await allRows(topaze(), query({ qualification: "pse" }));
    expect(ids(pse)).toEqual(
      pick((s) => s.some((q) => q.code === "PSE" && q.deadline !== "expired")),
    );
    const soon = await allRows(topaze(), query({ echeance: "proche" }));
    expect(ids(soon)).toEqual(pick((s) => s.some((q) => q.deadline === "soon")));
    const expired = await allRows(topaze(), query({ echeance: "expiree" }));
    expect(ids(expired)).toEqual(pick((s) => s.some((q) => q.deadline === "expired")));
    expect(soon.length + expired.length).toBeGreaterThan(0);
  });

  it("filters people WITHOUT a valid qualification: the exact complement, combinable", async () => {
    const all = ids(await allRows(topaze(), query()));
    const withPse = ids(await allRows(topaze(), query({ qualification: "PSE" })));
    const withoutPse = ids(await allRows(topaze(), query({ sans: "pse" })));
    expect(withPse.length).toBeGreaterThan(0);
    expect(withoutPse.length).toBeGreaterThan(0);
    expect(withoutPse.filter((id) => withPse.includes(id))).toEqual([]);
    expect([...withPse, ...withoutPse].sort()).toEqual(all);
    // « PSC but not PSE » (people to train), counted in SQL like the list.
    const psc = ids(await allRows(topaze(), query({ qualification: "PSC" })));
    const both = query({ qualification: "PSC", sans: "PSE" });
    const pscNotPse = await allRows(topaze(), both);
    expect(ids(pscNotPse)).toEqual(psc.filter((id) => !withPse.includes(id)));
    expect((await listDirectory(db, topaze(), both, { day })).total).toBe(pscNotPse.length);
  });

  it.each(["topaze", "action", "laser", "format", "format-gp", "diamant"])(
    "%s: « with » / « without » only return people whose trainings it may read (can())",
    async (key) => {
      const actor = who(key);
      const withPse = ids(await allRows(topaze(), query({ qualification: "PSE" })));
      const visible = await expectedVisible(actor);
      const facts = await loadPersonFactsMany(db, visible, day);
      const readable = visible.filter((id) => {
        const person = facts.get(id);
        return person !== undefined && can(actor, "training.read", { person }).allowed;
      });
      for (const [params, expected] of [
        [{ sans: "PSE" }, readable.filter((id) => !withPse.includes(id))],
        [{ qualification: "PSE" }, readable.filter((id) => withPse.includes(id))],
      ] as const) {
        const rows = await allRows(actor, query(params));
        expect(ids(rows)).toEqual(expected);
        expect((await listDirectory(db, actor, query(params), { day })).total).toBe(rows.length);
      }
    },
  );

  it("filters minors and trainers", async () => {
    const minors = await allRows(topaze(), query({ mineur: "1", statut: "ACTIVE,CANDIDATE" }));
    const sensitive = await db.personSensitive.findMany({
      where: { person: { status: { in: ["ACTIVE", "CANDIDATE"] } } },
      select: { personId: true, birthDate: true },
    });
    expect(ids(minors)).toEqual(
      sensitive
        .filter((s) => isMinorOn(s.birthDate, day))
        .map((s) => s.personId)
        .sort(),
    );
    expect(minors.length).toBeGreaterThan(0);
    const trainers = await allRows(topaze(), query({ formateur: "1" }));
    expect(trainers.length).toBe(
      await db.person.count({
        where: { isTrainer: true, status: { in: ["ACTIVE", "PAUSED", "SUSPENDED"] } },
      }),
    );
  });

  it("ignores invalid URL values", () => {
    expect(
      parseDirectoryQuery({
        statut: "ACTIVE,NOPE",
        echeance: "demain",
        apres: "../x",
        qualification: "x y",
        sans: "PSE;--",
      }),
    ).toMatchObject({
      statut: ["ACTIVE"],
      echeance: null,
      apres: null,
      qualification: null,
      sans: null,
    });
    expect(parseDirectoryQuery({ sans: " pse " }).sans).toBe("PSE");
  });
});

describe("archived people", () => {
  it("absent without the filter, present and openable with it, for every account", async () => {
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", archivedAt: null },
    });
    const team = async (actor: Actor) =>
      (await findTeam(db, actor, { codes: [], q: person.lastName }, day)).people.map((p) => p.ref);
    expect(await team(noFunction)).toContain(person.ref);
    await db.person.update({ where: { id: person.id }, data: { archivedAt: day } });
    try {
      for (const actor of [...Object.values(actors), noFunction]) {
        const search = { q: person.lastName };
        const without = await allRows(actor, query(search), 30);
        expect(ids(without)).not.toContain(person.id);
        expect(ids(await allRows(actor, query(), 30))).not.toContain(person.id);
        const found = (await allRows(actor, query({ ...search, archives: "1" }), 30)).find(
          (r) => r.id === person.id,
        );
        expect(found).toMatchObject({ archived: true, canOpen: true });
        expect(await lookupPerson(db, actor, person.ref)).toMatchObject({ access: "full" });
        // Exports and skills.
        const csv = (q: DirectoryQuery) => directoryExport(db, actor, q, day).then((e) => e.csv);
        expect(await csv(query(search))).not.toContain(person.ref);
        expect(await csv(query({ ...search, archives: "1" }))).toContain(person.ref);
        expect((await matrixExport(db, actor, null, day)).csv).not.toContain(person.ref);
        expect(await team(actor)).not.toContain(person.ref);
      }
    } finally {
      await db.person.update({ where: { id: person.id }, data: { archivedAt: null } });
    }
  });
});

describe("directory: number of queries", () => {
  it("is bounded and does not grow with the page size", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const actor = who("action");
      await listDirectory(counted, actor, query(), { day, pageSize: 5 });
      const small = queries.length;
      queries.length = 0;
      await listDirectory(counted, actor, query(), { day, pageSize: 50 });
      const large = queries.length;
      expect(small).toBeLessThanOrEqual(15);
      expect(large).toBe(small);
    } finally {
      await counted.$disconnect();
    }
  });
});
