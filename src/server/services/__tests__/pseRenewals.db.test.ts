import { beforeAll, describe, expect, it } from "vitest";
import { seedBase } from "../../../../prisma/seed/index";
import { alertsFor } from "@/server/alerts/load";
import { loadActor } from "@/server/auth/loadActor";
import { expiringSql } from "@/server/dashboard/indicators";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { runReminders } from "@/server/reminders/engine";
import { listDirectory, parseDirectoryQuery } from "@/server/services/directory";
import { prefectureExport } from "@/server/services/exports";
import { matrixCellDetail, matrixView } from "@/server/services/matrix";
import { personGlance } from "@/server/services/personGlance";
import { personTrainings } from "@/server/services/personProfile";
import { skillsView } from "@/server/services/skills";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { recordTrainingGroup } from "@/server/services/trainings";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

/*
 * An FCFPSE is worth an FCPSE (ADR-094), and none of the two has a deadline
 * without a PSE (ADR-095): the same answer on every screen that tells one.
 */

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
// Every FCPSE of 2026 is over in less than 60 days.
const day = d("2026-11-20");

interface Line {
  code: string;
  result?: "PASSED" | "REGISTERED" | "TO_CONFIRM" | "FAILED";
  date?: Date | null;
  expiresAt?: Date | null;
}
const PSE: Line = { code: "PSE", date: d("2020-05-01") };
const FCPSE: Line = { code: "FCPSE", date: d("2026-03-10"), expiresAt: d("2026-12-31") };
const OLD_FCPSE: Line = { code: "FCPSE", date: d("2025-03-10"), expiresAt: d("2025-12-31") };
const FCFPSE: Line = { code: "FCFPSE", date: d("2026-05-12"), expiresAt: d("2027-12-31") };

let actor: Actor;
const refs = new Map<string, string>();
const ref = (code: string) => refs.get(code) ?? "";

async function person(lines: Line[], status: "ACTIVE" | "PAUSED" | "SUSPENDED" = "ACTIVE") {
  const p = await makePerson(db, { status, nivol: testNivol() });
  for (const { code, ...line } of lines)
    await db.trainingRecord.create({
      data: { personId: p.id, referenceId: ref(code), result: "PASSED", ...line },
    });
  return p;
}

/** What each screen says of the FCPSE of this person. */
async function told({ id, ref: personRef }: { id: string; ref: string }) {
  const facts = await loadPersonFacts(db, id, day);
  if (!facts) throw new Error("facts");
  const codes = ["FCPSE", "FCFPSE"];
  const listed = async (params: Record<string, string>) =>
    (await listDirectory(db, actor, parseDirectoryQuery(params), { day, pageSize: 500 })).rows.some(
      (r) => r.ref === personRef,
    );
  await db.notification.deleteMany();
  await runReminders(db, day);
  const expiring = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p WHERE p.id = ${id} AND ${expiringSql(
      { key: "K", label: "FCPSE", kind: "valid", required: ["FCPSE"], excluded: [] },
      day,
      60,
    )}`;
  const alerts = await alertsFor(db, actor, { day, personIds: [id], scope: "all" });
  const needs = await loadTrainingNeeds(db, actor, day, [id]);
  const skills = await skillsView(db, actor, "FCPSE", day);
  return {
    page: (await personTrainings(db, actor, id, facts, 60, day)).qualifications
      .filter((q) => codes.includes(q.code))
      .map((q) => `${q.code} ${q.deadline}${q.via ? ` ${q.via}` : ""}${q.withoutPse ? " ?" : ""}`),
    alerts: alerts
      .filter((a) => a.code === "FCPSE_WITHOUT_PSE" || a.code.startsWith("TRAINING_EXPIR"))
      .map((a) => a.code),
    needs: needs.map((n) => n.code).filter((c) => codes.includes(c)),
    reminders: await db.notification.count({ where: { title: { contains: "échéance" } } }),
    recycle: await listed({ raccourci: "recycler" }),
    with: await listed({ avec: "FCPSE" }),
    without: await listed({ sans: "FCPSE" }),
    skill: skills.people.find((p) => p.ref === personRef)?.state ?? null,
    soon: expiring.length === 1,
  };
}

const QUIET = { alerts: [], needs: [], reminders: 0, recycle: false, soon: false };
const HELD = { ...QUIET, with: true, without: false, skill: "VALID" };
const NOT_HELD = { ...QUIET, with: false, without: true, skill: null };

describe("the renewals of the PSE, the same on every screen", () => {
  beforeAll(async () => {
    await resetDatabase(db);
    await seedBase(db);
    const user = await makeUser(db);
    // A function, for the reminders to have somebody to reach.
    await db.userProfile.create({ data: { userId: user.id, profile: "FORMAT" } });
    const loaded = await loadActor(db, user.id);
    if (!loaded) throw new Error("actor");
    actor = loaded;
    for (const r of await db.referenceItem.findMany()) refs.set(r.code, r.id);
  }, 60_000);

  it("the FCPSE alone: over at the end of the year, told everywhere", async () => {
    const said = await told(await person([PSE, FCPSE]));
    expect(said).toMatchObject({
      page: ["FCPSE soon"],
      alerts: ["TRAINING_EXPIRING"],
      needs: ["FCPSE"],
      recycle: true,
      with: true,
      without: false,
      soon: true,
    });
    expect(said.reminders).toBeGreaterThan(0);
    await db.trainingRecord.deleteMany();
  });

  it.each<[string, Line[]]>([
    ["the FCFPSE of the same year", [PSE, FCPSE, FCFPSE]],
    ["the FCFPSE after an FCPSE that is over", [PSE, OLD_FCPSE, FCFPSE]],
    ["the FCFPSE only", [PSE, FCFPSE]],
  ])("%s: nothing to renew before 31/12/2027", async (_, lines) => {
    expect(await told(await person(lines))).toEqual({
      ...HELD,
      page: ["FCPSE ok FCFPSE", "FCFPSE ok"],
    });
    await db.trainingRecord.deleteMany();
  });

  it.each<[string, Line[]]>([
    ["no PSE at all", [FCPSE]],
    ["an FCPSE that is over, no PSE", [OLD_FCPSE]],
    [
      "a PSE that is only planned",
      [{ ...PSE, result: "REGISTERED", date: d("2027-02-01") }, FCPSE],
    ],
    ["a PSE that she failed", [{ ...PSE, result: "FAILED" }, FCPSE]],
  ])("%s: no deadline, one line to correct", async (_, lines) => {
    expect(await told(await person(lines))).toEqual({
      ...NOT_HELD,
      page: ["FCPSE none ?"],
      alerts: ["FCPSE_WITHOUT_PSE"],
    });
    await db.trainingRecord.deleteMany();
  });

  it.each<[string, Line]>([
    ["undated", { code: "PSE", date: null }],
    ["over", { ...PSE, expiresAt: d("2022-12-31") }],
  ])("a PSE that is %s is a PSE: the FCPSE keeps its deadline", async (_, pse) => {
    const said = await told(await person([pse, FCPSE]));
    expect(said.page).toEqual(["FCPSE soon"]);
    expect(said.alerts).not.toContain("FCPSE_WITHOUT_PSE");
    expect(said.recycle).toBe(true);
    await db.trainingRecord.deleteMany();
  });

  it("an FCPSE that is only planned says nothing, with or without a PSE", async () => {
    const planned: Line = { ...FCPSE, result: "REGISTERED", date: d("2026-12-05") };
    for (const lines of [[planned], [PSE, planned]])
      expect(await told(await person(lines))).toMatchObject({ ...QUIET, page: [], with: false });
    await db.trainingRecord.deleteMany();
  });

  it("the table: the cell of the FCPSE says by what, and « PSE à vérifier »", async () => {
    const trainer = await person([PSE, FCFPSE]);
    const alone = await person([FCPSE]);
    const { rows, columns } = await matrixView(db, actor, { category: null }, day);
    const at = columns.findIndex((c) => c.code === "FCPSE");
    const cell = (of: { ref: string }) =>
      JSON.stringify(rows.find((r) => r.ref === of.ref)?.cells[at]);
    expect(cell(trainer)).toContain("FCFPSE");
    expect(cell(alone)).toContain("PSE à vérifier");
    const detail = await matrixCellDetail(
      db,
      actor,
      { personId: trainer.id, referenceId: ref("FCPSE") },
      day,
    );
    // Its own lines only: there is nothing to edit here.
    expect(detail.records).toEqual([]);
    await db.trainingRecord.deleteMany();
  });

  it("the export for the préfecture follows the setting and the same rule", async () => {
    await db.setting.update({
      where: { key: "PREFECTURE_CODES" },
      data: { value: ["PSE", "FCPSE"] },
    });
    const trainer = await person([PSE, FCFPSE]);
    const alone = await person([FCPSE]);
    const { csv } = await prefectureExport(db, actor, day);
    const mine = (nivol: string | null) =>
      csv.split("\r\n").filter((l) => l.split(";")[2] === nivol && l.includes("FCPSE"));
    expect(mine(trainer.nivol)).toHaveLength(1);
    expect(mine(trainer.nivol)[0]).toContain("31/12/2027");
    expect(mine(alone.nivol)).toEqual([]);
    await db.trainingRecord.deleteMany();
  });

  it("registering for an FCPSE without a PSE warns and does not refuse", async () => {
    const without = await person([]);
    const holder = await person([{ code: "PSE", date: null }]);
    const entry = (personId: string) => ({
      referenceId: ref("FCPSE"),
      date: d("2026-12-05"),
      result: "REGISTERED" as const,
      personIds: [personId],
    });
    const warned = await recordTrainingGroup(db, actor, entry(without.id), day);
    if (warned.saved) throw new Error("no warning");
    expect(warned.warnings.map((w) => w.code)).toEqual(["MISSING_PREREQUISITE"]);
    const again = { ...entry(without.id), acceptedWarnings: warned.warningsKey };
    expect((await recordTrainingGroup(db, actor, again, day)).saved).toBe(true);
    expect((await recordTrainingGroup(db, actor, entry(holder.id), day)).saved).toBe(true);
    // The rule, not the reference: nothing was written there.
    expect(await db.referenceItemPrerequisite.count({ where: { itemId: ref("FCPSE") } })).toBe(0);
    await db.trainingRecord.deleteMany();
  });
});

describe("the common core of the PSE", () => {
  const companions = async (p: { id: string }) =>
    (await loadTrainingNeeds(db, actor, day, [p.id])).flatMap((n) =>
      n.people.flatMap((q) =>
        q.reasons.some((r) => r.kind === "COMPANION")
          ? [`${n.code} ${String(q.reasons.length)}`]
          : [],
      ),
    );

  it("OPR and ECG for who holds the PSE, active or paused", async () => {
    const lines: [Line[], string[]][] = [
      [[PSE], ["OPR 1", "ECG 1"]],
      [[{ code: "PSE", date: null }], ["OPR 1", "ECG 1"]],
      [[PSE, { code: "OPR", date: d("2021-01-01") }], ["ECG 1"]],
      [[PSE, { code: "OPR", date: d("2026-12-05"), result: "REGISTERED" }], ["ECG 1"]],
      [[], []],
      [[{ ...PSE, result: "REGISTERED", date: d("2027-02-01") }], []],
      [[{ ...PSE, expiresAt: d("2022-12-31") }], []],
    ];
    for (const [given, expected] of lines) {
      expect(await companions(await person(given))).toEqual(expected);
      expect(await companions(await person(given, "PAUSED"))).toEqual(expected);
      expect(await companions(await person(given, "SUSPENDED"))).toEqual([]);
    }
  });

  it("her page: a card, one line per module, and the alert is not said twice", async () => {
    const glance = async (p: { id: string }) => {
      const facts = await loadPersonFacts(db, p.id, day);
      if (!facts) throw new Error("facts");
      return personGlance(db, actor, p.id, facts, day);
    };
    const seen = await glance(
      await person([PSE, { code: "ECG", date: d("2027-01-12"), result: "REGISTERED" }]),
    );
    expect(seen.companions).toEqual([
      {
        of: "PSE",
        modules: [
          { code: "OPR", state: "MISSING", date: null },
          { code: "ECG", state: "PLANNED", date: d("2027-01-12") },
        ],
      },
    ]);
    const lines = seen.items.map((i) => `${i.kind} ${i.kind === "VALIDATE" ? "" : i.code}`);
    expect(lines).toContain("REGISTER OPR");
    expect(lines).not.toContain("ALERT COMPANION_MISSING");
    expect((await glance(await person([]))).companions).toEqual([]);
  });

  it("the setting decides", async () => {
    await db.setting.update({
      where: { key: "REQUIRED_COMPANIONS" },
      data: { value: { PSE: ["ECG"] } },
    });
    expect(await companions(await person([PSE]))).toEqual(["ECG 1"]);
  });
});
