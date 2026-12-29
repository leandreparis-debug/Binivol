import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { can } from "@/server/policy/can";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { candidacyBoard } from "@/server/services/candidacies";
import { dashboardFor } from "@/server/services/dashboard";
import { directoryExport, matrixExport, prefectureExport } from "@/server/services/exports";
import { parseDirectoryQuery } from "@/server/services/directory";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};
const KEYS = ["topaze", "action", "laser", "format", "format-gp", "diamant", "format-diamant"];

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of KEYS) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (actor) actors[key] = actor;
  }
}, 180_000);

/** People of `actor` for `action` among the statuses, decided by can() (not SQL). */
async function seenByCan(actor: Actor, action: Parameters<typeof can>[1], statuses: string[]) {
  const people = await db.person.findMany({
    where: { status: { in: statuses as never }, archivedAt: null },
    select: { id: true },
  });
  const facts = await loadPersonFactsMany(
    db,
    people.map((p) => p.id),
    day,
  );
  return [...facts.values()]
    .filter((person) => can(actor, action, { person }).allowed)
    .map((f) => f.personId);
}

describe("figures by function", () => {
  it("one block per function, in a stable order, without duplicates", async () => {
    const blocks = await dashboardFor(db, who("format-diamant"), day);
    expect(blocks.map((b) => b.profile)).toEqual(["FORMAT", "DIAMANT"]);
    // TOPAZE: the DLUS dashboard replaces the block (step 16, dlusDashboard.db.test.ts).
    expect((await dashboardFor(db, who("topaze"), day)).map((b) => b.profile)).toEqual([]);
  });

  /*
   * Recorded on the demo data BEFORE every account got the same rights, when a
   * block counted what its profile could see. A block still counts the people
   * its function follows, not everybody.
   */
  const FORMAT = { "Dates à venir": 4, "Résultats à reporter": 1, "Demandes enregistrées": 5 };
  const DIAMANT = {
    "Relances échues": 1,
    "Dossiers à contresigner": 1,
    "Points de suivi à venir": 2,
    "Nouveaux bénévoles": 5,
  };
  const FORMAT_TODO = ["fcpse", "pse", "dash_fpsc", "tcau"].map(
    (s) => `/formations/sessions/seed_session_${s}`,
  );
  const DIAMANT_TODO = ["P-00053", "P-00054"].map((ref) => `/benevoles/${ref}?onglet=suivi`);
  const trainings = (...refs: string[]) => refs.map((ref) => `/benevoles/${ref}?onglet=formations`);

  it.each<[string, { stats: Record<string, number>; todo: string[] }[]]>([
    ["topaze", []],
    [
      "action",
      [
        {
          stats: {
            "PSE valides": 45,
            "PSE qui expirent": 1,
            "Tronc commun incomplet": 46,
            "Équipiers disponibles": 42,
          },
          todo: trainings("P-00038"),
        },
      ],
    ],
    [
      "laser",
      [
        {
          stats: { "TCAU valides": 22, "CI et CI SDIS nommés": 3, "Expirations à venir": 1 },
          todo: trainings("P-00038"),
        },
      ],
    ],
    ["format", [{ stats: FORMAT, todo: FORMAT_TODO }]],
    [
      "format-gp",
      [
        {
          stats: { "Formateurs et assistants actifs": 15, "Recyclages à faire": 9 },
          todo: trainings("P-00013", "P-00018", "P-00022", "P-00033", "P-00043"),
        },
      ],
    ],
    ["diamant", [{ stats: DIAMANT, todo: DIAMANT_TODO }]],
    [
      "format-diamant",
      [
        { stats: FORMAT, todo: FORMAT_TODO },
        { stats: DIAMANT, todo: DIAMANT_TODO },
      ],
    ],
  ])("%s: same figures as before", async (key, expected) => {
    const blocks = await dashboardFor(db, who(key), day);
    expect(
      blocks.map((b) => ({
        stats: Object.fromEntries(b.stats.map((s) => [s.label, s.value])),
        todo: b.todo.map((t) => t.href),
      })),
    ).toEqual(expected);
  });

  it("charts, funnel and cohorts: same as before", async () => {
    const [format, diamant] = await dashboardFor(db, who("format-diamant"), day);
    expect(format?.charts.map((c) => c.data)).toEqual([
      [
        { label: "PSE", primary: 3 },
        { label: "TCAU", primary: 2 },
      ],
    ]);
    expect(diamant?.funnel?.map((s) => [s.stage, s.count])).toEqual([
      ["FIRST_CONTACT", 1],
      ["MEETING", 1],
      ["CONFIRMED", 2],
      ["FILE", 3],
      ["GAIA", 1],
    ]);
    expect(diamant?.cohorts?.map((c) => [c.entered, c.retained])).toEqual([
      ...Array.from({ length: 6 }, () => [0, 0]),
      [1, 0],
      [0, 0],
    ]);
  });

  it("counts the points DIAMANT follows even behind hundreds of others", async () => {
    // P-00026 is no newcomer: DIAMANT does not follow her.
    const other = await db.person.findUniqueOrThrow({ where: { ref: "P-00026" } });
    const before = new Date("2026-10-01T00:00:00.000Z");
    await db.followUp.createMany({
      data: Array.from({ length: 301 }, () => ({
        personId: other.id,
        kind: "ANNUAL" as const,
        scheduledAt: before,
      })),
    });
    try {
      const [block] = await dashboardFor(db, who("diamant"), day);
      expect(block?.stats.find((s) => s.label === "Points de suivi à venir")).toMatchObject({
        value: 2,
        hint: "sous 31 jours, personnes suivies par DIAMANT",
      });
      expect(block?.todo.map((t) => t.href)).toEqual(DIAMANT_TODO);
    } finally {
      await db.followUp.deleteMany({ where: { personId: other.id, scheduledAt: before } });
    }
  });

  it("« Relances échues » opens the list of the candidates it counts", async () => {
    const [block] = await dashboardFor(db, who("diamant"), day);
    const stat = block?.stats.find((s) => s.label === "Relances échues");
    expect(stat?.href).toBe("/candidats?responsable=tous&retard=1");
    const board = await candidacyBoard(
      db,
      who("diamant"),
      { owner: "all", overdueOnly: true, source: null, showAbandoned: false },
      day,
    );
    expect(stat?.value).toBeGreaterThan(0);
    expect(board.cards).toHaveLength(stat?.value ?? 0);
    expect(board.cards.every((c) => c.followUp === "overdue")).toBe(true);
  });
});

describe("exports", () => {
  it("préfecture: active volunteers with PSE or FPSE valid, journaled", async () => {
    const before = await db.accessLog.count({ where: { scope: "EXPORT" } });
    const result = await prefectureExport(db, who("topaze"), day);
    expect(result.csv.startsWith("﻿Nom;Prénom;NIVOL;Formation;Date d'obtention;Échéance\r\n")).toBe(
      true,
    );
    expect(result.rows).toBeGreaterThan(0);
    expect(result.fileName).toBe("binivol-prefecture-2026-11-06.csv");
    const lines = result.csv.trim().split("\r\n").slice(1);
    expect(lines.every((l) => /;(PSE|FPSE) : /.test(l))).toBe(true);
    // Only active people.
    const nivols = lines.map((l) => l.split(";")[2]).filter(Boolean);
    const statuses = await db.person.findMany({
      where: { nivol: { in: nivols as string[] } },
      select: { status: true },
    });
    expect(statuses.every((s) => s.status === "ACTIVE")).toBe(true);
    const log = await db.accessLog.findFirstOrThrow({
      where: { scope: "EXPORT" },
      orderBy: { at: "desc" },
    });
    expect(log).toMatchObject({
      userId: who("topaze").userId,
      context: `export:prefecture:${String(result.rows)} lignes`,
    });
    expect(await db.accessLog.count({ where: { scope: "EXPORT" } })).toBe(before + 1);
  });

  it("same exports for every account, each one journaled", async () => {
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    const exportsOf = async (actor: Actor) => [
      (await prefectureExport(db, actor, day)).csv,
      (await directoryExport(db, actor, parseDirectoryQuery({}), day)).csv,
      (await matrixExport(db, actor, null, day)).csv,
    ];
    const reference = await exportsOf(who("topaze"));
    for (const actor of [who("diamant"), who("action"), noFunction]) {
      const before = await db.accessLog.count({ where: { scope: "EXPORT" } });
      expect(await exportsOf(actor)).toEqual(reference);
      expect(await db.accessLog.count({ where: { scope: "EXPORT" } })).toBe(before + 3);
    }
  });

  it("matrix: everybody present; directory: non-sensitive columns", async () => {
    const matrix = await matrixExport(db, who("laser"), "TRONC_COMMUN", day);
    const ids = await seenByCan(who("laser"), "training.read", ["ACTIVE", "PAUSED", "SUSPENDED"]);
    expect(matrix.rows).toBe(ids.length);
    expect(matrix.csv.split("\r\n")[0]).toBe("﻿Référence;Nom;GQS;CRB;TCAU;TCAS;PSC");
    const directory = await directoryExport(db, who("topaze"), parseDirectoryQuery({}), day);
    expect(directory.csv.split("\r\n")[0]).toBe(
      "﻿Référence;Nom;Prénom;NIVOL;Statut;E-mail;Téléphone;Compétences",
    );
    expect(directory.csv).not.toMatch(/\d{2}\/\d{2}\/(19|20)\d{2}/);
  });
});
