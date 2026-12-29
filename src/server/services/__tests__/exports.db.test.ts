import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { can } from "@/server/policy/can";
import { loadPersonFactsMany } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { parseDirectoryQuery } from "@/server/services/directory";
import { directoryExport, matrixExport, prefectureExport } from "@/server/services/exports";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};
const KEYS = ["topaze", "action", "laser", "diamant"];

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
