import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "@/server/db";
import type * as MailModule from "@/server/mail";
import { runDailyTask } from "@/server/services/automation";
import { retryErasures } from "@/server/services/erasureRetry";
import { memoryStorage } from "@/server/storage/memory";
import { inbox } from "@/test/db/arrivals";
import {
  addDossier,
  breakPage,
  dossierAnswers,
  ERASED,
  filedDossier,
  FULL,
  held,
  LONG_AGO,
  SECRETS,
  sensitiveRows,
  setErasure,
  volunteer,
} from "@/test/db/erasures";
import { makeUser } from "@/test/db/factories";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedBase } from "../../../../prisma/seed/index";

/** The daily retry of the erasures that wait (ADR-084). Fictional data only. */
const db = getTestDb();
const now = new Date("2027-02-01T06:00:00.000Z");
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let storage = memoryStorage();
const retry = (when = now) => retryErasures(db, () => storage, when);

let mails = inbox("smtp");
vi.mock("@/server/mail", async (original) => ({
  ...(await original<typeof MailModule>()),
  getMail: () => mails,
}));

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  await setErasure(db, "ON");
  storage = memoryStorage();
  mails = inbox("smtp");
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("retryErasures", () => {
  it.each(["OFF", "on", true, null])(
    "setting %s: no query on a sensitive table, nothing written, no number",
    async (value) => {
      await volunteer(db, { mark: LONG_AGO });
      if (value === null) await db.setting.delete({ where: { key: "SENSITIVE_ERASURE" } });
      else await setErasure(db, value);
      const before = await sensitiveRows(db);
      const queries: string[] = [];
      const watched = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
      try {
        expect(await retryErasures(watched, () => storage, now)).toBeNull();
      } finally {
        await watched.$disconnect();
      }
      expect(queries.length).toBeGreaterThan(0);
      expect(queries.filter((q) => !q.includes('"settings"'))).toEqual([]);
      expect(await sensitiveRows(db)).toEqual(before);
    },
  );

  it("erases marked people only, on paper or with a filed attestation", async () => {
    const paper = await volunteer(db, { mark: LONG_AGO });
    const filed = await volunteer(db, { mark: LONG_AGO });
    await filedDossier(db, storage, filed);
    const unmarked = await volunteer(db);
    expect(await retry()).toEqual({ erased: 2, waiting: 0, failed: 0 });
    expect(await held(db, paper)).toEqual(ERASED);
    expect(await held(db, filed)).toEqual(ERASED);
    expect(await held(db, unmarked)).toEqual(FULL);
    expect(await retry()).toEqual({ erased: 0, waiting: 0, failed: 0 });
  });

  it("waits, and keeps the mark: file lost, attestation missing, dossier sent, birth unreadable", async () => {
    const lost = await volunteer(db, { mark: LONG_AGO });
    const { storageKey } = await filedDossier(db, storage, lost);
    storage.files.delete(storageKey);
    const pending = await volunteer(db, { mark: LONG_AGO });
    await addDossier(db, pending, "COMPLETE");
    const sent = await volunteer(db, { mark: LONG_AGO });
    await addDossier(db, sent, "SUBMITTED");
    const unreadable = await volunteer(db, { mark: LONG_AGO });
    await addDossier(db, unreadable, "VOID", { identity: { birthDate: "04/05/1990" } });
    const before = await sensitiveRows(db);
    expect(await retry()).toEqual({ erased: 0, waiting: 4, failed: 0 });
    expect(await sensitiveRows(db)).toEqual(before);
  });

  it("a minor: her birth goes on her 18th birthday in Paris, not the day before", async () => {
    const personId = await volunteer(db, { birth: "2009-02-01", mark: LONG_AGO });
    // 23:30 in Paris on 31 January.
    expect(await retry(new Date("2027-01-31T22:30:00.000Z"))).toEqual({
      erased: 1,
      waiting: 0,
      failed: 0,
    });
    expect(await held(db, personId)).toEqual({
      address: false,
      birth: true,
      contacts: true,
      marked: true,
    });
    // 00:30 in Paris on 1 February, still 31 January in UTC.
    expect((await retry(new Date("2027-01-31T23:30:00.000Z")))?.erased).toBe(1);
    expect(await held(db, personId)).toEqual(ERASED);
  });

  it("two days late: the next run does it", async () => {
    const personId = await volunteer(db, { birth: "2009-02-01", mark: LONG_AGO });
    await retry(at("2027-01-20"));
    expect((await retry(at("2027-02-03")))?.erased).toBe(1);
    expect(await held(db, personId)).toEqual(ERASED);
  });

  it("at most 100 people a run, the oldest mark first; those who wait take nobody's place", async () => {
    const waiting = await volunteer(db, { mark: new Date("2025-01-01T00:00:00.000Z") });
    await addDossier(db, waiting, "SUBMITTED");
    const latest = await volunteer(db, { mark: new Date("2026-03-01T00:00:00.000Z") });
    for (let i = 0; i < 100; i++) await volunteer(db, { mark: LONG_AGO });
    expect(await retry()).toEqual({ erased: 100, waiting: 1, failed: 0 });
    expect(await held(db, latest)).toEqual({ ...FULL, marked: true });
    expect(await retry()).toEqual({ erased: 1, waiting: 1, failed: 0 });
  });

  it("one failure: the others go on, and the log says neither who nor what", async () => {
    const first = await volunteer(db, { mark: at("2026-01-01") });
    const broken = await volunteer(db, { mark: at("2026-01-02") });
    const last = await volunteer(db, { mark: at("2026-01-03") });
    const logs = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const repair = await breakPage(db, broken);
    try {
      expect(await retry()).toEqual({ erased: 2, waiting: 0, failed: 1 });
    } finally {
      await repair();
    }
    const said = JSON.stringify([...logs, out, err].flatMap((spy) => spy.mock.calls));
    vi.restoreAllMocks();
    expect(await held(db, first)).toEqual(ERASED);
    expect(await held(db, last)).toEqual(ERASED);
    expect(await held(db, broken)).toEqual({ ...FULL, marked: true });
    expect(said).toContain("Effacement en échec");
    for (const secret of [...SECRETS, broken]) expect(said).not.toContain(secret);
    expect((await retry())?.erased).toBe(1);
  });
});

describe("in the daily task", () => {
  const run = async (when = now) => {
    const result = await runDailyTask(db, when, () => storage);
    const { summary } = await db.jobRun.findFirstOrThrow({ orderBy: { day: "desc" } });
    return { result, summary };
  };

  it("OFF: nothing is said nor done", async () => {
    await setErasure(db, "OFF");
    const personId = await volunteer(db, { mark: LONG_AGO });
    const { result, summary } = await run();
    expect(result.status).toBe("done");
    expect(result).not.toHaveProperty("erasures");
    expect(summary).not.toHaveProperty("erasures");
    expect(await held(db, personId)).toEqual({ ...FULL, marked: true });
  });

  it("18 today: she is wished a happy birthday, then her birth goes; three numbers are kept", async () => {
    await db.setting.update({ where: { key: "GREETING_EMAILS_ENABLED" }, data: { value: true } });
    const personId = await volunteer(db, {
      birth: "2009-02-01",
      mark: LONG_AGO,
      person: { email: "lina@exemple.test" },
    });
    const { result, summary } = await run();
    expect(result.greetings).toBe(1);
    expect(await held(db, personId)).toEqual(ERASED);
    expect(summary).toMatchObject({ erasures: { erased: 1, waiting: 0, failed: 0 } });
    expect(JSON.stringify([result, summary])).not.toMatch(/2009|keepUntil/);
  });

  it("the digest of that day does not announce what the same run has just erased", async () => {
    await makeUser(db);
    // Late for the task of the day before.
    await db.jobRun.create({ data: { job: "daily", day: at("2027-01-31"), status: "DONE" } });
    await db.setting.updateMany({ data: { updatedAt: LONG_AGO } });
    const done = await volunteer(db, { mark: LONG_AGO });
    const waits = await volunteer(db, { mark: LONG_AGO, person: { firstName: "Attend" } });
    await addDossier(db, waits, "COMPLETE", dossierAnswers());
    await run();
    const text = mails.sent.map((m) => m.text).join("\n");
    expect(text).toContain("l'attestation n'est pas rangée");
    expect(text).not.toContain("l'effacement n'a pas encore eu lieu");
    expect(await held(db, done)).toEqual(ERASED);
  });

  it("a failure stops neither the digest nor the task", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await makeUser(db);
    const repair = await breakPage(db, await volunteer(db, { mark: LONG_AGO }));
    try {
      const { result, summary } = await run();
      expect(result).toMatchObject({ status: "done", digests: 1 });
      expect(summary).toMatchObject({ erasures: { erased: 0, waiting: 0, failed: 1 } });
    } finally {
      await repair();
    }
  });
});
