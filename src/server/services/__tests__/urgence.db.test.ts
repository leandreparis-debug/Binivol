import { beforeEach, expect, it, vi } from "vitest";
import type { Actor } from "@/server/policy/types";
import { notifyUrgence } from "@/server/services/urgence";
import { makePerson, makeReference, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

const m = vi.hoisted(() => ({ sent: [] as { text: string }[] }));
vi.mock("../automation", () => ({
  sendAutomated: (_db: unknown, mail: { messages: { text: string }[] }) => {
    m.sent.push(...mail.messages);
    return Promise.resolve("SENT");
  },
}));

const db = getTestDb();
const now = new Date("2026-11-06T09:00:00.000Z");
const actor: Actor = {
  userId: "u1",
  name: "Responsable",
  email: "responsable@exemple.test",
  profiles: new Set(),
};

beforeEach(async () => {
  await resetDatabase(db);
  m.sent = [];
});

it("the e-mail gives the name in use and sorts by it, never the birth name", async () => {
  await db.setting.createMany({
    data: [
      { key: "URGENCE_NOTIFY_CODES", value: ["TCAU"] },
      { key: "URGENCE_NOTIFY_RECIPIENTS", value: ["urgence@exemple.test"] },
    ],
  });
  const tcau = await makeReference(db, { code: "TCAU" });
  const recordIds: string[] = [];
  for (const [firstName, lastName, usageName] of [
    ["Alix", "Aubin", "Zola"],
    ["Alix", "Martin", null],
  ] as const) {
    const person = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      firstName,
      lastName,
      usageName,
    });
    const record = await db.trainingRecord.create({
      data: { personId: person.id, referenceId: tcau.id, result: "PASSED", date: now },
    });
    recordIds.push(record.id);
  }
  await notifyUrgence(db, actor, { reference: tcau, result: "PASSED", date: now, recordIds });
  expect(m.sent).toHaveLength(1);
  for (const { text } of m.sent) {
    expect(text).not.toContain("Aubin");
    expect(text.indexOf("Alix Martin")).toBeGreaterThan(-1);
    expect(text.indexOf("Alix Zola")).toBeGreaterThan(text.indexOf("Alix Martin"));
  }
});
