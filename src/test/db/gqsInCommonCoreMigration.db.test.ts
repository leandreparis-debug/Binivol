import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { getTestDb, resetDatabase } from "./testDatabase";

const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((n) => n.endsWith("_gqs_in_common_core"));
const key = "CORE_TRAINING_CODES";

beforeEach(async () => {
  await resetDatabase(db);
});

it.each([
  ["the old default", ["CRB", "TCAU", "TCAS"], ["CRB", "GQS", "TCAU", "TCAS"]],
  ["already complete", ["CRB", "GQS", "TCAU", "TCAS"], ["CRB", "GQS", "TCAU", "TCAS"]],
  ["another choice", ["CRB", "TCAS"], ["CRB", "TCAS"]],
  ["the same codes in another order", ["TCAU", "CRB", "TCAS"], ["TCAU", "CRB", "TCAS"]],
  ["nothing asked", [], []],
])("migration gqs_in_common_core: %s", async (_, before, after) => {
  const sql = readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");
  await db.setting.create({ data: { key, value: before } });
  await db.setting.create({ data: { key: "PREFECTURE_CODES", value: ["CRB", "TCAU", "TCAS"] } });
  for (let run = 0; run < 2; run++) {
    await db.$executeRawUnsafe(sql);
    expect((await db.setting.findUniqueOrThrow({ where: { key } })).value).toEqual(after);
  }
  const other = await db.setting.findUniqueOrThrow({ where: { key: "PREFECTURE_CODES" } });
  expect(other.value).toEqual(["CRB", "TCAU", "TCAS"]);
});
