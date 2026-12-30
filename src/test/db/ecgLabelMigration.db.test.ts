import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { REFERENCE_ITEMS } from "../../../prisma/seed/referenceData";
import { makeReference } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

const db = getTestDb();
const folder = readdirSync("prisma/migrations").find((n) => n.endsWith("_ecg_label"));
const OLD = "Formation ECG (réseau de secours)";

beforeEach(async () => {
  await resetDatabase(db);
});

it.each([
  ["the old label", "ECG", OLD, "Formation ECG"],
  ["a label chosen since", "ECG", "ECG des équipes", "ECG des équipes"],
  ["the same label on another code", "AUTRE", OLD, OLD],
  ["CI_SDIS", "CI_SDIS", "CI réseau de secours SDIS", "CI réseau de secours SDIS"],
])("migration ecg_label: %s", async (_, code, before, after) => {
  const sql = readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");
  await makeReference(db, { code, label: before });
  for (let run = 0; run < 2; run++) {
    await db.$executeRawUnsafe(sql);
    expect((await db.referenceItem.findUniqueOrThrow({ where: { code } })).label).toBe(after);
  }
});

it("a new database has the same label", () => {
  expect(REFERENCE_ITEMS.find((r) => r.code === "ECG")?.label).toBe("Formation ECG");
});
