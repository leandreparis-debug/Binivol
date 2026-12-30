import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import type { Prisma } from "@/generated/prisma/client";
import { isMinorOn } from "@/lib/age";
import { loadAlertPeople } from "@/server/alerts/load";
import { recordProblems, statesOf } from "@/server/alerts/rules";
import { loadActor } from "@/server/auth/loadActor";
import { createDb } from "@/server/db";
import { can } from "@/server/policy/can";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { isValidState } from "@/server/qualification";
import {
  directoryEmails,
  listDirectory,
  parseDirectoryQuery,
  type DirectoryQuery,
  type DirectoryRow,
} from "@/server/services/directory";
import { directoryExport, matrixExport } from "@/server/services/exports";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { lookupPerson } from "@/server/services/personProfile";
import { traineeBoard } from "@/server/services/trainees";
import { qualificationsOf } from "@/server/trainingSummary";
import { makeMission, makePerson, makeReference, testNivol } from "@/test/db/factories";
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
async function expectedVisible(actor: Actor, statuses = ["ACTIVE", "PAUSED"]) {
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
      where: { status: { in: ["ACTIVE", "PAUSED"] } },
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

  it("filters by a valid qualification, and by deadline (soon, expired) like the pure states", async () => {
    const records = await db.trainingRecord.findMany({
      where: {
        result: "PASSED",
        cancelledAt: null,
        person: { status: { in: ["ACTIVE", "PAUSED"] } },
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

    const references = await db.referenceItem.findMany({ select: { id: true, code: true } });
    const pseId = records.find((r) => r.reference.code === "PSE")?.referenceId ?? "";
    const holdsPse = [...byPerson].filter(([, list]) =>
      isValidState(statesOf({ records: list }, day, 60, references).get(pseId)?.status ?? "NONE"),
    );
    const pse = await allRows(topaze(), query({ qualification: "pse" }));
    expect(ids(pse)).toEqual(holdsPse.map(([id]) => id).sort());
    const soon = await allRows(topaze(), query({ echeance: "proche" }));
    expect(ids(soon)).toEqual(pick((s) => s.some((q) => q.deadline === "soon")));
    const expired = await allRows(topaze(), query({ echeance: "expiree" }));
    expect(ids(expired)).toEqual(pick((s) => s.some((q) => q.deadline === "expired")));
    expect(soon.length + expired.length).toBeGreaterThan(0);
  });

  it("filters people WITHOUT a valid qualification: the exact complement, combinable", async () => {
    const all = ids(await allRows(topaze(), query()));
    const withPse = ids(await allRows(topaze(), query({ qualification: "PSE" })));
    const withoutBase = ids(await allRows(topaze(), query({ sans: "pse" })));
    expect(withPse.length).toBeGreaterThan(0);
    expect(withoutBase.length).toBeGreaterThan(0);
    expect(withoutBase.filter((id) => withPse.includes(id))).toEqual([]);
    expect([...withPse, ...withoutBase].sort()).toEqual(all);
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
        where: { isTrainer: true, status: { in: ["ACTIVE", "PAUSED"] } },
      }),
    );
  });
});

describe("archived people", () => {
  it("absent without the filter, present and openable with it, for every account", async () => {
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", archivedAt: null },
    });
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
      }
    } finally {
      await db.person.update({ where: { id: person.id }, data: { archivedAt: null } });
    }
  });
});

const ALL = "CANDIDATE,ACTIVE,PAUSED,SUSPENDED,INACTIVE,LEFT";
const list = (params: Record<string, string> = {}, pageSize = 500) =>
  listDirectory(db, topaze(), query(params), { day, pageSize });
const listed = async (params: Record<string, string> = {}) => ids((await list(params)).rows);
const plus = (days: number) => new Date(day.getTime() + days * 86_400_000);

/** An active volunteer whose record has nothing to correct. */
const volunteer = (data: Partial<Prisma.PersonUncheckedCreateInput> = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), email: "a@binivol.test", ...data });
async function pass(
  personId: string,
  code: string,
  data: Partial<Prisma.TrainingRecordUncheckedCreateInput> = {},
) {
  const { id } = await db.referenceItem.findUniqueOrThrow({ where: { code } });
  await db.trainingRecord.create({
    data: { personId, referenceId: id, result: "PASSED", date: plus(-100), ...data },
  });
}

describe("directory: with and without several skills", () => {
  const NAME = "Combinaison";
  const who4 = ["both", "ecg", "opr", "none"] as const;
  const people = new Map<string, string>();
  /** Which of the four people match. */
  const matching = async (params: Record<string, string>) => {
    const found = await listed({ q: NAME, ...params });
    return who4.filter((k) => found.includes(people.get(k) ?? ""));
  };

  beforeAll(async () => {
    for (const key of who4) {
      const { id } = await volunteer({ lastName: NAME });
      people.set(key, id);
      await pass(id, "PSE");
      if (key === "both" || key === "ecg") await pass(id, "ECG");
      if (key === "both" || key === "opr") await pass(id, "OPR");
    }
  });
  afterAll(async () => {
    await db.person.deleteMany({ where: { lastName: NAME } });
  });

  it("avec: all, or any", async () => {
    expect(await matching({ avec: "ECG,OPR" })).toEqual(["both"]);
    expect(await matching({ avec: "ECG,OPR", avecMode: "une" })).toEqual(["both", "ecg", "opr"]);
  });

  it("sans: without one of them, or without any", async () => {
    expect(await matching({ sans: "ECG,OPR" })).toEqual(["ecg", "opr", "none"]);
    expect(await matching({ sans: "ECG,OPR", sansMode: "aucune" })).toEqual(["none"]);
  });

  it("avec and sans combine (PSE without ECG or OPR)", async () => {
    expect(await matching({ avec: "PSE", sans: "ECG,OPR" })).toEqual(["ecg", "opr", "none"]);
    expect(await matching({ avec: "PSE,ECG", sans: "OPR" })).toEqual(["ecg"]);
    expect(await matching({ avec: "PSC", sans: "OPR" })).toEqual([]);
  });

  it("the same skill on both sides matches nobody", async () => {
    expect(await matching({ avec: "ECG", sans: "ECG" })).toEqual([]);
  });

  it("one skill: both modes give the same people", async () => {
    expect(await matching({ avec: "ECG", avecMode: "une" })).toEqual(["both", "ecg"]);
    expect(await matching({ avec: "ECG" })).toEqual(["both", "ecg"]);
    expect(await matching({ sans: "ECG", sansMode: "aucune" })).toEqual(["opr", "none"]);
    expect(await matching({ sans: "ECG" })).toEqual(["opr", "none"]);
  });

  it("an unknown skill: nobody with it, everybody without it", async () => {
    expect(await matching({ avec: "NOPE" })).toEqual([]);
    expect(await matching({ sans: "NOPE" })).toEqual([...who4]);
  });

  it("« sans » is the complement of « avec » inside the same statuses, functions included", async () => {
    for (const statut of ["", "ACTIVE", "SUSPENDED,LEFT", ALL]) {
      const all = await listed({ statut });
      for (const [codes, avecMode, sansMode] of [
        ["PSE", "", ""],
        ["CI", "", ""],
        ["PSE,OPR", "", ""],
        ["PSE,OPR", "une", "aucune"],
      ] as const) {
        const avec = await listed({ statut, avec: codes, avecMode });
        const sans = await listed({ statut, sans: codes, sansMode });
        expect([...avec, ...sans].sort(), `${statut} ${codes} ${avecMode}`).toEqual(all);
      }
    }
    expect((await listed({ avec: "CI" })).length).toBeGreaterThan(0);
  });

  it("the former « qualification » gives the same people as « avec »", async () => {
    const former = await listed({ qualification: "PSE", sans: "ECG" });
    expect(former.length).toBeGreaterThan(0);
    expect(former).toEqual(await listed({ avec: "PSE", sans: "ECG" }));
  });
});

describe("directory: who is listed", () => {
  it("leaves out suspended, left and archived people, each back with its own filter", async () => {
    const NAME = "Presence";
    const make = async (status: "ACTIVE" | "PAUSED" | "SUSPENDED" | "INACTIVE" | "LEFT") =>
      (await volunteer({ lastName: NAME, status, leftAt: status === "LEFT" ? day : null })).id;
    const active = await make("ACTIVE");
    const paused = await make("PAUSED");
    const suspended = await make("SUSPENDED");
    const inactive = await make("INACTIVE");
    const left = await make("LEFT");
    const archived = (await volunteer({ lastName: NAME, archivedAt: day })).id;
    try {
      const present = [active, paused].sort();
      expect(await listed({ q: NAME })).toEqual(present);
      expect(await listed({ q: NAME, statut: "SUSPENDED" })).toEqual([suspended]);
      expect(await listed({ q: NAME, statut: "INACTIVE" })).toEqual([inactive]);
      expect(await listed({ q: NAME, statut: "LEFT" })).toEqual([left]);
      expect(await listed({ q: NAME, archives: "1" })).toEqual([archived]);
    } finally {
      await db.person.deleteMany({ where: { lastName: NAME } });
    }
  });

  it("« Archivé » alone: every archived person; with a status: that status, archived or not", async () => {
    const NAME = "Rangement";
    const make = async (status: "CANDIDATE" | "ACTIVE" | "LEFT", archivedAt: Date | null) =>
      (
        await volunteer({
          lastName: NAME,
          status,
          archivedAt,
          leftAt: status === "LEFT" ? day : null,
        })
      ).id;
    const active = await make("ACTIVE", null);
    const left = await make("LEFT", null);
    const oldCandidate = await make("CANDIDATE", day);
    const oldActive = await make("ACTIVE", day);
    const oldLeft = await make("LEFT", day);
    try {
      for (const [params, expected] of [
        [{}, [active]],
        [{ archives: "1" }, [oldCandidate, oldActive, oldLeft]],
        [{ statut: "LEFT" }, [left]],
        [{ statut: "LEFT", archives: "1" }, [left, oldLeft]],
      ] as const) {
        const q = { q: NAME, ...params };
        const page = await list(q);
        expect(ids(page.rows)).toEqual([...expected].sort());
        expect(page.total).toBe(expected.length);
        expect(page.shortcuts.tous).toBe(expected.length);
        const { emails } = await directoryEmails(db, topaze(), query(q), day);
        expect(emails).toHaveLength(expected.length);
        const { csv } = await directoryExport(db, topaze(), query(q), day);
        expect([...csv.matchAll(/^"?(P-\d+)/gm)].map((m) => m[1])).toEqual(
          page.rows.map((r) => r.ref),
        );
      }
    } finally {
      await db.person.deleteMany({ where: { lastName: NAME } });
    }
  });
});

describe("directory: shortcuts", () => {
  it("counts follow the search and the filters, and equal the lists they open", async () => {
    for (const params of [
      {},
      { statut: ALL },
      { avec: "PSE" },
      { sans: "PSE", statut: "ACTIVE" },
      { q: "a" },
    ] as Record<string, string>[]) {
      const page = await list(params);
      const { tous, ...counts } = page.shortcuts;
      expect(tous).toBe((await listed(params)).length);
      expect(page.total).toBe(tous);
      for (const [raccourci, count] of Object.entries(counts)) {
        const opened = await list({ ...params, raccourci });
        expect(opened.rows.length, `${JSON.stringify(params)} ${raccourci}`).toBe(count);
        expect(opened.total).toBe(count);
        expect(opened.shortcuts).toEqual(page.shortcuts);
      }
    }
    const { shortcuts } = await list();
    expect(Math.min(...Object.values(shortcuts))).toBeGreaterThan(0);
  });

  it("« À recycler » is what expired, what expires soon and the yearly courses to do", async () => {
    const rows = (await list()).rows;
    const toDo = rows.filter((r) => r.toSettle.some((i) => i.kind === "DUE"));
    expect(toDo.length).toBeGreaterThan(0);
    const union = new Set([
      ...(await listed({ echeance: "proche" })),
      ...(await listed({ echeance: "expiree" })),
      ...ids(toDo),
    ]);
    expect(await listed({ raccourci: "recycler" })).toEqual([...union].sort());
    // Each of them has the reason on her row, and nobody else has one.
    const due = rows.filter((r) =>
      r.toSettle.some((i) => ["EXPIRED", "EXPIRING", "DUE"].includes(i.kind)),
    );
    expect(ids(due)).toEqual([...union].sort());
  });

  it("the pass that counts decides: an older one neither hides it nor makes it expired", async () => {
    const NAME = "Quicompte";
    // PSE: the latest pass is expired, an older one never expires, another runs longer.
    const missed = await volunteer({ lastName: NAME, firstName: "expired" });
    await pass(missed.id, "PSE", { date: plus(-900), expiresAt: null });
    await pass(missed.id, "PSE", { date: plus(-800), expiresAt: plus(400) });
    await pass(missed.id, "PSE", { date: plus(-300), expiresAt: plus(-5) });
    // PSE: the latest pass never expires, the older one is expired.
    const held = await volunteer({ lastName: NAME, firstName: "held" });
    await pass(held.id, "PSE", { date: plus(-900), expiresAt: plus(-300) });
    await pass(held.id, "PSE", { date: plus(-100), expiresAt: null });
    try {
      const { rows } = await list({ q: NAME });
      expect(rows.map((r) => [r.firstName, r.skills, r.toSettle, r.training?.next])).toEqual([
        [
          "expired",
          [],
          [{ kind: "EXPIRED", code: "PSE", expiresAt: plus(-5), plannedOn: null }],
          { code: "PSE", expiresAt: plus(-5), deadline: "expired" },
        ],
        ["held", ["PSE"], [], null],
      ]);
      expect(await listed({ q: NAME, raccourci: "recycler" })).toEqual([missed.id]);
      expect(await listed({ q: NAME, echeance: "expiree" })).toEqual([missed.id]);
      expect(await listed({ q: NAME, echeance: "proche" })).toEqual([]);
    } finally {
      await db.person.deleteMany({ where: { lastName: NAME } });
    }
  });

  it("« Secouristes » equals the figure of Chiffres", async () => {
    const { indicators } = await dlusDashboard(db, topaze(), { day });
    const figure = indicators.find((i) => i.key === "SECOURISTES")?.value;
    expect(figure).toBeGreaterThan(0);
    expect((await list()).shortcuts.secouristes).toBe(figure);
  });

  it("« Stagiaires » is the list of « Parcours », the withdrawn ones with their status", async () => {
    const board = await traineeBoard(db, topaze(), {}, day);
    expect(board.total).toBeGreaterThan(0);
    const page = await list({ raccourci: "stagiaires" });
    expect(ids(page.rows)).toEqual(board.rows.map((r) => r.personId).sort());
    expect(page.shortcuts.stagiaires).toBe(board.total);
    const [someone] = board.rows;
    if (!someone) throw new Error("seed");
    await db.person.update({ where: { id: someone.personId }, data: { status: "SUSPENDED" } });
    try {
      expect((await list()).shortcuts.stagiaires).toBe(board.total - 1);
      const away = { statut: "SUSPENDED,INACTIVE", raccourci: "stagiaires" };
      expect(await listed(away)).toEqual([someone.personId]);
    } finally {
      await db.person.update({
        where: { id: someone.personId },
        data: { status: someone.status },
      });
    }
  });

  it("« Fiche à corriger » in SQL equals recordProblems for every person of the seed", async () => {
    // Cases the seed may not have: a candidate without a birth date, an empty e-mail.
    const extra = [
      await makePerson(db, { email: "b@binivol.test" }),
      await volunteer({ email: "" }),
      await volunteer(),
    ];
    try {
      const everybody = await db.person.findMany({ select: { id: true } });
      const { people } = await loadAlertPeople(
        db,
        everybody.map((p) => p.id),
        day,
      );
      const expected = people.filter((p) => recordProblems(p).length > 0);
      const found = await list({ statut: ALL, archives: "1", raccourci: "corriger" });
      expect(ids(found.rows)).toEqual(ids(expected));
      expect(expected.length).toBeGreaterThan(2);
      expect(expected.length).toBeLessThan(people.length);
      const { rows } = await list({ statut: ALL, archives: "1" });
      const problems = new Map(people.map((p) => [p.id, recordProblems(p)]));
      for (const row of rows) {
        const kinds = row.toSettle.map((i) => i.kind);
        expect(
          kinds.filter((k) => !["EXPIRED", "EXPIRING", "DUE"].includes(k)).sort(),
          row.ref,
        ).toEqual([...(problems.get(row.id) ?? [])].sort());
      }
    } finally {
      await db.person.deleteMany({ where: { id: { in: extra.map((p) => p.id) } } });
    }
  });

  it("a person expired and registered is in « À recycler », with the date taken", async () => {
    const person = await volunteer({ lastName: "Recyclage" });
    const { id: referenceId } = await db.referenceItem.findUniqueOrThrow({
      where: { code: "PSE" },
    });
    const session = await db.trainingSession.create({
      data: { referenceId, startDate: plus(30) },
    });
    try {
      await pass(person.id, "PSE", { expiresAt: plus(-5) });
      await pass(person.id, "OPR", { expiresAt: plus(20) });
      await pass(person.id, "PSE", { result: "REGISTERED", date: null, sessionId: session.id });
      const page = await list({ q: "Recyclage", raccourci: "recycler" });
      expect(page.rows.map((r) => r.toSettle)).toEqual([
        [
          { kind: "EXPIRED", code: "PSE", expiresAt: plus(-5), plannedOn: plus(30) },
          { kind: "EXPIRING", code: "OPR", expiresAt: plus(20), plannedOn: null },
        ],
      ]);
      // A date called off is not a date taken.
      await db.trainingSession.update({ where: { id: session.id }, data: { cancelledAt: day } });
      const after = await list({ q: "Recyclage" });
      expect(after.rows[0]?.toSettle[0]?.plannedOn).toBeNull();
    } finally {
      await db.person.delete({ where: { id: person.id } });
      await db.trainingSession.delete({ where: { id: session.id } });
    }
  });
});

describe("directory: what a row says", () => {
  it("lists every valid skill, trainings then functions in progress", async () => {
    const person = await volunteer({ lastName: "Competent" });
    try {
      for (const code of ["PSC", "PSE", "ECG", "OPR"]) await pass(person.id, code);
      await pass(person.id, "TCAU", { expiresAt: plus(-1) });
      const ci = await db.referenceItem.findUniqueOrThrow({ where: { code: "CI" } });
      const ended = await makeReference(db, { kind: "FUNCTION" });
      await db.appointment.createMany({
        data: [
          { personId: person.id, referenceId: ci.id },
          { personId: person.id, referenceId: ended.id, endDate: plus(-1) },
        ],
      });
      const [row] = (await list({ q: "Competent" })).rows;
      expect([...(row?.skills ?? [])].sort()).toEqual(["CI", "ECG", "OPR", "PSC", "PSE"]);
      expect(row?.skills.at(-1)).toBe("CI");
      // The export has them all, not the first three.
      const { csv } = await directoryExport(db, topaze(), query({ q: "Competent" }), day);
      expect(csv).toContain((row?.skills ?? []).join(", "));
      await db.appointment.deleteMany({ where: { personId: person.id } });
      await db.referenceItem.delete({ where: { id: ended.id } });
    } finally {
      await db.person.delete({ where: { id: person.id } });
    }
  });

  it("the skills of a row are the ones « avec » finds", async () => {
    const { rows } = await list({ statut: ALL });
    const codes = new Set(rows.flatMap((r) => r.skills));
    expect(codes.size).toBeGreaterThan(5);
    for (const code of codes) {
      expect(await listed({ statut: ALL, avec: code }), code).toEqual(
        ids(rows.filter((r) => r.skills.includes(code))),
      );
    }
  });
});

describe("directory: last mission", () => {
  const NAME = "Missionnaire";
  const seen = new Map<string, string>();
  const missions: string[] = [];

  beforeAll(async () => {
    const join = async (
      personId: string,
      days: number,
      line: Partial<Prisma.MissionAttendanceUncheckedCreateInput> = {},
      called: Partial<Prisma.MissionUncheckedCreateInput> = {},
    ) => {
      const mission = await makeMission(db, { date: plus(days), ...called });
      missions.push(mission.id);
      await db.missionAttendance.create({
        data: { missionId: mission.id, personId, state: "PRESENT", ...line },
      });
    };
    for (const key of [
      "never1",
      "never2",
      "removed",
      "absent",
      "cancelled",
      "old",
      "same1",
      "same2",
      "recent",
    ]) {
      seen.set(key, (await volunteer({ lastName: NAME, firstName: key })).id);
    }
    const id = (key: string) => seen.get(key) ?? "";
    await join(id("removed"), -3, { removedAt: day, removedById: topaze().userId });
    await join(id("absent"), -3, { state: "ABSENT" });
    await join(
      id("cancelled"),
      -3,
      {},
      {
        cancelledAt: day,
        cancelledById: topaze().userId,
        cancelReason: "Test",
      },
    );
    await join(id("old"), -500);
    await join(id("same1"), -40);
    await join(id("same2"), -40);
    await join(id("recent"), -40);
    await join(id("recent"), -2);
  });
  afterAll(async () => {
    await db.missionAttendance.deleteMany({ where: { missionId: { in: missions } } });
    await db.mission.deleteMany({ where: { id: { in: missions } } });
    await db.person.deleteMany({ where: { lastName: NAME } });
  });

  it("says the last confirmed presence and the missions of 12 months", async () => {
    const { rows } = await list({ q: NAME });
    const byName = Object.fromEntries(
      rows.map((r) => [r.firstName, [r.lastMission, r.missions12]]),
    );
    expect(byName).toEqual({
      never1: [null, 0],
      never2: [null, 0],
      removed: [null, 0],
      absent: [null, 0],
      cancelled: [null, 0],
      old: [plus(-500), 0],
      same1: [plus(-40), 1],
      same2: [plus(-40), 1],
      recent: [plus(-2), 2],
    });
  });

  it("sorts nobody seen first, then the oldest, page after page without gap or duplicate", async () => {
    const order = [
      ...["absent", "cancelled", "never1", "never2", "removed"],
      ...["old", "same1", "same2", "recent"],
    ];
    for (const size of [1, 2, 3, 7, 50]) {
      const rows = await allRows(topaze(), query({ q: NAME, tri: "mission" }), size);
      expect(
        rows.map((r) => r.firstName),
        String(size),
      ).toEqual(order);
    }
    const whole = await allRows(topaze(), query({ statut: ALL, tri: "mission" }), 7);
    expect(ids(whole)).toEqual(await listed({ statut: ALL }));
    expect(new Set(ids(whole)).size).toBe(whole.length);
  });
});

/** One case per filter, shortcut and sort. */
const CASES: Record<string, string>[] = [
  {},
  { avec: "PSE,OPR" },
  { avec: "PSE,CI", avecMode: "une" },
  { sans: "PSE,OPR" },
  { sans: "PSE,OPR", sansMode: "aucune" },
  { avec: "PSE", sans: "OPR" },
  { raccourci: "recycler" },
  { raccourci: "secouristes" },
  { raccourci: "corriger" },
  { raccourci: "stagiaires" },
  { statut: "SUSPENDED" },
  { tri: "mission" },
];

describe("directory: export and e-mails", () => {
  /** References in the order of the file. */
  const refsOf = (csv: string) => [...csv.matchAll(/^"?(P-\d+)/gm)].map((m) => m[1]);

  it.each(CASES)("same people as the screen, in the same order: %o", async (params) => {
    const { rows } = await list(params);
    expect(rows.length).toBeGreaterThan(0);
    const file = await directoryExport(db, topaze(), query(params), day);
    expect(refsOf(file.csv)).toEqual(rows.map((r) => r.ref));
    const { emails, without } = await directoryEmails(db, topaze(), query(params), day);
    expect(emails).toEqual(rows.flatMap((r) => (r.email ? [r.email] : [])));
    expect(emails.length + without).toBe(rows.length);
  });

  it("the e-mails are those of every page, 500 at most", async () => {
    const NAME = "Courriel";
    await db.person.createMany({
      data: Array.from({ length: 503 }, (_, i) => ({
        firstName: `N${String(i)}`,
        lastName: NAME,
        status: "ACTIVE" as const,
        nivol: testNivol(),
        email: i < 501 ? `n${String(i)}@binivol.test` : i === 501 ? "" : null,
      })),
    });
    try {
      const { emails, without } = await directoryEmails(db, topaze(), query({ q: NAME }), day);
      expect(emails).toHaveLength(500);
      expect(without).toBe(2);
    } finally {
      await db.person.deleteMany({ where: { lastName: NAME } });
    }
  });

  it("a selection is added to the filters, never instead of them", async () => {
    const [a, b] = (await list({ avec: "PSE" })).rows;
    const [other] = (await list({ sans: "PSE" })).rows;
    const [suspended] = (await list({ statut: "SUSPENDED" })).rows;
    if (!a || !b || !other || !suspended) throw new Error("seed");
    const chosen = async (params: Record<string, string>, refs: string[]) =>
      refsOf((await directoryExport(db, topaze(), query(params), day, refs)).csv).sort();
    expect(await chosen({}, [a.ref, other.ref])).toEqual([a.ref, other.ref].sort());
    expect(await chosen({ avec: "PSE" }, [a.ref, other.ref])).toEqual([a.ref]);
    expect(await chosen({}, [a.ref, suspended.ref])).toEqual([a.ref]);
    // An unknown reference adds nobody, and an empty selection is nobody.
    expect(await chosen({}, [b.ref, "P-99999"])).toEqual([b.ref]);
    expect(await chosen({}, ["P-99999"])).toEqual([]);
    expect(await chosen({}, [])).toEqual([]);
  });

  it("writes the same line in the access log as before", async () => {
    const before = (await db.accessLog.findMany({ select: { id: true } })).map((l) => l.id);
    const file = await directoryExport(db, topaze(), query({ avec: "PSE" }), day);
    const logs = await db.accessLog.findMany({
      where: { scope: "EXPORT", id: { notIn: before } },
    });
    expect(logs.map((l) => l.context)).toEqual([`export:annuaire:${String(file.rows)} lignes`]);
    expect(file.csv.split("\r\n")[0]).toContain(
      "Référence;Nom;Prénom;NIVOL;Statut;E-mail;Téléphone;Compétences",
    );
  });
});

describe("directory: cost", () => {
  it("runs 17 queries at most, the same number for 5 or 50 rows, 0 or 10 skills", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    const codes = (await db.referenceItem.findMany({ take: 10, orderBy: { sortOrder: "asc" } }))
      .map((r) => r.code)
      .join(",");
    const cost = async (params: Record<string, string>, pageSize: number) => {
      queries.length = 0;
      const { rows } = await listDirectory(counted, topaze(), query(params), { day, pageSize });
      expect(rows.length).toBeGreaterThan(0);
      return queries.length;
    };
    try {
      const small = await cost({}, 5);
      // 16, plus the trainings that may be held through another one.
      expect(small).toBeLessThanOrEqual(17);
      expect(await cost({}, 50)).toBe(small);
      expect(await cost({ avec: codes, avecMode: "une" }, 50)).toBe(small);
      expect(await cost({ sans: codes, tri: "mission", raccourci: "corriger" }, 50)).toBe(small);
    } finally {
      await counted.$disconnect();
    }
  });
});
