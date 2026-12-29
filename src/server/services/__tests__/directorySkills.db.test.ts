import { afterAll, beforeAll, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { listDirectory, parseDirectoryQuery } from "@/server/services/directory";
import { skillNames, skillOptions } from "@/server/services/directorySkills";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
let actor: Actor;

beforeAll(async () => {
  await seedDemo(db);
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("topaze");
  actor = loaded;
});
afterAll(async () => {
  await db.$disconnect();
});

it("offers every active skill, trainings and functions, the most held first", async () => {
  const options = await skillOptions(db, actor, day);
  const active = await db.referenceItem.findMany({ where: { active: true } });
  expect(options.map((o) => o.code).sort()).toEqual(active.map((r) => r.code).sort());
  // The order is the one of the totals « avec » gives.
  const totals: number[] = [];
  for (const { code } of options) {
    const page = await listDirectory(db, actor, parseDirectoryQuery({ avec: code }), {
      day,
      pageSize: 1,
    });
    totals.push(page.total);
  }
  expect(totals).toEqual([...totals].sort((a, b) => b - a));
  expect(totals[0]).toBeGreaterThan(0);
});

it("leaves out an inactive skill", async () => {
  await db.referenceItem.update({ where: { code: "PSC" }, data: { active: false } });
  try {
    const codes = (await skillOptions(db, actor, day)).map((o) => o.code);
    expect(codes).not.toContain("PSC");
    expect(codes).toContain("PSE");
    // Somebody may still hold it: it keeps its name.
    expect(await skillNames(db)).toMatchObject({ PSC: "PSC", CHEF_PAPS: "Chef de PAPS" });
  } finally {
    await db.referenceItem.update({ where: { code: "PSC" }, data: { active: true } });
  }
});
