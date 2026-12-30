import { beforeAll, expect, it, vi } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import { createDb, type Db } from "@/server/db";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import HomePage from "../page";

const m = vi.hoisted((): { db: unknown; actor: unknown } => ({ db: null, actor: null }));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: () => Promise.resolve(m.actor) }));
vi.mock("@/server/auth/actor", () => ({ requireActor: () => Promise.resolve(m.actor) }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => m.db,
}));

const db = getTestDb();

beforeAll(async () => {
  await seedDemo(db);
  const { id } = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
  m.actor = await loadActor(db, id);
}, 180_000);

/** The real page, not a copy of what it reads: a second computation would show here. */
it.each([
  ["Ma liste", {}],
  ["one counter", { voir: "retard" }],
  ["« À corriger », everything", { voir: "corriger", pour: "tous" }],
  ["« À corriger », one rule", { voir: "corriger", regle: "B3_DUE" }],
])("%s: at most 60 queries", async (_, query) => {
  const queries: string[] = [];
  const counting: Db = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
  try {
    await counting.$queryRaw`SELECT 1`;
    queries.length = 0;
    m.db = counting;
    await HomePage({ searchParams: Promise.resolve(query as Record<string, string>) });
    expect(queries.length).toBeGreaterThan(20);
    expect(queries.length).toBeLessThanOrEqual(60);
  } finally {
    await counting.$disconnect();
  }
});
