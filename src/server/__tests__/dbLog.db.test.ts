import { afterEach, expect, it, vi } from "vitest";
import { resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { createDb } from "../db";

const SECRET = "12 allée des Essais";

/** Everything the console says about a query whose error quotes a value. */
async function printed(options: { logQueries?: boolean }) {
  const spies = (["log", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
  const db = createDb(resolveTestDatabaseUrl(), options);
  await expect(
    db.$executeRawUnsafe(`DO $$ BEGIN RAISE EXCEPTION '${SECRET}'; END $$`),
  ).rejects.toThrow(SECRET);
  await db.$disconnect();
  const said = JSON.stringify(spies.flatMap((s) => s.mock.calls));
  vi.restoreAllMocks();
  return said;
}
afterEach(() => vi.restoreAllMocks());

it("a failed query: the log says where, never the message", async () => {
  const said = await printed({});
  expect(said).toContain("Requête en échec");
  expect(said).not.toContain(SECRET);
});

it("the whole text in development only", async () => {
  expect(await printed({ logQueries: true })).toContain(SECRET);
});
