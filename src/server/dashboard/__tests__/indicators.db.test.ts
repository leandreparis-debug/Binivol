import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { DEFAULT_INDICATORS, type DashboardIndicator } from "@/lib/indicators";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { listDirectory } from "@/server/services/directory";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { figurePeople } from "@/server/services/peopleFigures";
import { makePerson, makeReference, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { parseFigureQuery } from "../peopleFigures";

/** One rule for a valid skill (ADR-080): Chiffres and the directory name the same people. */
const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const plus = (days: number) => new Date(day.getTime() + days * 86_400_000);
let actor: Actor;

beforeAll(async () => {
  await seedDemo(db, { today: day });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("topaze");
  actor = loaded;
}, 180_000);

async function listed(params: Record<string, string>): Promise<string[]> {
  const { rows } = await listDirectory(db, actor, parseDirectoryQuery(params), {
    day,
    pageSize: 1000,
  });
  return rows.map((r) => r.id).sort();
}

async function withIndicators(items: readonly DashboardIndicator[], run: () => Promise<void>) {
  const key = "DASHBOARD_INDICATORS";
  const value = items as never;
  await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  try {
    await run();
  } finally {
    await db.setting.update({ where: { key }, data: { value: DEFAULT_INDICATORS as never } });
  }
}
const valid = (key: string, required: string[]): DashboardIndicator => ({
  key,
  label: key,
  kind: "valid",
  required,
  excluded: [],
});

describe("Chiffres and the directory, on the seed", () => {
  it("« Secouristes »: the figure, its list, the shortcut and avec=PSE", async () => {
    const people = await listed({ avec: "PSE", statut: "ACTIVE" });
    expect(people.length).toBeGreaterThan(0);
    expect(await listed({ indicateur: "SECOURISTES" })).toEqual(people);
    expect(await listed({ raccourci: "secouristes" })).toEqual(people);
    const { indicators } = await dlusDashboard(db, actor, { day });
    expect(indicators.find((i) => i.key === "SECOURISTES")?.value).toBe(people.length);
  });

  it("each default indicator is the « avec » of its codes, without those it excludes", async () => {
    for (const def of DEFAULT_INDICATORS.filter((d) => d.kind === "valid")) {
      const some = async (codes: string[]) =>
        new Set(
          (await Promise.all(codes.map((avec) => listed({ avec, statut: "ACTIVE" })))).flat(),
        );
      const excluded = await some(def.excluded);
      const expected = [...(await some(def.required))].filter((id) => !excluded.has(id)).sort();
      expect(await listed({ indicateur: def.key }), def.key).toEqual(expected);
    }
  });

  it("an indicator on any skill, trainings and functions, is avec=<code>", async () => {
    const codes = (await db.referenceItem.findMany({ select: { code: true } })).map((r) => r.code);
    const keyOf = (code: string) => `K_${code}`;
    await withIndicators(
      codes.map((code) => valid(keyOf(code), [code])),
      async () => {
        for (const code of codes) {
          const expected = await listed({ avec: code, statut: "ACTIVE" });
          expect(await listed({ indicateur: keyOf(code) }), code).toEqual(expected);
        }
      },
    );
  }, 60_000);

  it("a PSE2 is a PSE1 for both", async () => {
    const pse2 = await makeReference(db, { code: "PSE2" });
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await db.trainingRecord.create({
      data: { personId: person.id, referenceId: pse2.id, result: "PASSED", date: plus(-30) },
    });
    await withIndicators([valid("NIVEAU_1", ["PSE1"])], async () => {
      expect(await listed({ avec: "PSE1" })).toEqual([person.id]);
      expect(await listed({ indicateur: "NIVEAU_1" })).toEqual([person.id]);
    });
  });

  it("a skill about to end says when, function or higher level", async () => {
    const job = await makeReference(db, { kind: "FUNCTION" });
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await db.appointment.create({
      data: { personId: person.id, referenceId: job.id, startDate: plus(-30), endDate: plus(9) },
    });
    await withIndicators([valid("EN_POSTE", [job.code])], async () => {
      const query = parseFigureQuery({ voir: "expire", cle: "EN_POSTE" });
      const { people } = await figurePeople(db, actor, query, day);
      expect(people.map((p) => [p.ref, p.detail])).toEqual([[person.ref, "Expire le 15/11/2026"]]);
    });
  });
});
