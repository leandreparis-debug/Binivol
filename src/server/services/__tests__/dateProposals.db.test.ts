import { beforeEach, describe, expect, it } from "vitest";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { loadActor } from "@/server/auth/loadActor";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import {
  noteProposal,
  personProposals,
  proposableTraining,
  proposalPage,
} from "@/server/services/dateProposals";
import { makePerson, makeReference, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-12-31");
let actor: Actor;
let ecg: { id: string };

beforeEach(async () => {
  await resetDatabase(db);
  const loaded = await loadActor(db, (await makeUser(db)).id);
  if (!loaded) throw new Error("no actor");
  actor = loaded;
  ecg = await makeReference(db, { code: "ECG", label: "Formation ECG" });
});

const volunteer = (lastName: string, extra: object = {}) =>
  makePerson(db, {
    status: "ACTIVE",
    nivol: testNivol(),
    firstName: "Alix",
    lastName,
    email: `${lastName.toLowerCase()}@exemple.test`,
    ...extra,
  });
const line = (personId: string, data: object) =>
  db.trainingRecord.create({
    data: { personId, referenceId: ecg.id, result: "REGISTERED", ...data },
  });
const without = parseDirectoryQuery({ sans: "ECG", statut: "ACTIVE" });
const open = (directory: typeof without | null) =>
  proposalPage(db, actor, { code: "ECG", directory }, day);

describe("proposalPage", () => {
  it("the search of the directory, without who has a date already", async () => {
    const free = await volunteer("Aaa");
    const planned = await volunteer("Bbb", { email: null });
    const holder = await volunteer("Ccc");
    await volunteer("Ddd", { email: null, phone: "0600000000" });
    await line(planned.id, { date: d("2027-01-16") });
    await line(holder.id, { result: "PASSED", date: d("2026-01-10") });
    const page = await open(without);
    expect(page?.leftOut).toEqual({ planned: 1, notReady: 0, gone: 0 });
    expect(page?.people.map((p) => [p.name, p.email, p.state])).toEqual([
      ["Alix Aaa", "aaa@exemple.test", "NEVER"],
      ["Alix Ddd", null, "NEVER"],
    ]);
    expect(page?.people[0]?.id).toBe(free.id);
  });

  it("leaves out who waits for a result, a course begun, and who left", async () => {
    const attended = await volunteer("Aaa");
    const secondDay = await volunteer("Bbb");
    const absent = await volunteer("Ccc");
    const toConfirm = await volunteer("Ddd");
    await volunteer("Eee", { status: "LEFT", leftAt: day });
    await line(attended.id, { date: d("2026-12-28") });
    const session = await db.trainingSession.create({
      data: { referenceId: ecg.id, startDate: d("2026-12-30"), endDate: day },
    });
    await line(secondDay.id, { sessionId: session.id });
    await line(absent.id, { result: "ABSENT", date: d("2026-11-01") });
    await line(toConfirm.id, { result: "TO_CONFIRM", date: d("2026-12-20") });
    const page = await open(parseDirectoryQuery({ sans: "ECG", statut: "ACTIVE,LEFT" }));
    expect(page?.people.map((p) => p.id)).toEqual([absent.id]);
    expect(page?.leftOut).toEqual({ planned: 3, notReady: 0, gone: 1 });
  });

  it("the PSE is not proposed to a candidate, who may not be registered", async () => {
    await makeReference(db, { code: "PSE", label: "Premiers secours" });
    const ready = await volunteer("Aaa");
    await volunteer("Bbb", { status: "CANDIDATE", nivol: null });
    const directory = parseDirectoryQuery({ sans: "PSE", statut: "ACTIVE,CANDIDATE" });
    const page = await proposalPage(db, actor, { code: "PSE", directory }, day);
    expect(page?.people.map((p) => p.id)).toEqual([ready.id]);
    expect(page?.leftOut).toEqual({ planned: 0, notReady: 1, gone: 0 });
  });

  it("« À inscrire »: a course that expired is to do again; its known dates", async () => {
    const p = await volunteer("Aaa");
    await line(p.id, { result: "PASSED", date: d("2024-01-10"), expiresAt: d("2026-01-10") });
    await db.trainingWish.create({ data: { personId: p.id, referenceId: ecg.id } });
    const session = { referenceId: ecg.id, startDate: d("2027-01-16"), place: "Local" };
    await db.trainingSession.create({ data: session });
    await db.trainingSession.create({
      data: { ...session, startDate: d("2027-01-20"), cancelledAt: day },
    });
    const page = await open(null);
    expect(page?.people).toMatchObject([{ id: p.id, state: "AGAIN", until: null }]);
    expect(page?.dates).toEqual([{ startDate: d("2027-01-16"), endDate: null, place: "Local" }]);
  });

  it("no page and no button for a function, a code out of use or unknown", async () => {
    await makeReference(db, { code: "CI", kind: "FUNCTION" });
    await makeReference(db, { code: "OLD", active: false });
    for (const code of ["CI", "OLD", "NOPE"]) {
      expect(await proposalPage(db, actor, { code, directory: null }, day)).toBeNull();
      expect(await proposableTraining(db, actor, code)).toBeNull();
    }
    expect(await proposableTraining(db, actor, "ECG")).toBe("ECG");
  });
});

describe("noteProposal", () => {
  const dates = [
    { day: "2027-02-06", lastDay: "2027-02-07" },
    { day: "2027-01-16", lastDay: null },
  ];

  it("writes the journal of each person, once a day, and registers nobody", async () => {
    const [a, b] = [await volunteer("Aaa"), await volunteer("Bbb")];
    const input = { referenceId: ecg.id, personIds: [a.id, b.id, a.id], dates };
    const both = await Promise.all([
      noteProposal(db, actor, input),
      noteProposal(db, actor, input),
    ]);
    expect(both.map((r) => r.noted).sort()).toEqual([0, 2]);
    const comments = await db.personComment.findMany();
    expect(comments).toHaveLength(2);
    expect(comments[0]).toMatchObject({
      authorId: actor.userId,
      body: "Dates proposées par mail pour ECG : 16/01/2027, du 06/02/2027 au 07/02/2027.",
    });
    expect(await db.trainingRecord.count()).toBe(0);
    expect(await db.auditLog.count({ where: { entity: "PersonComment" } })).toBe(2);
    const page = await open(without);
    expect(page?.people[0]?.proposedAt).toEqual(expect.any(Date));
    const facts = await loadPersonFacts(db, a.id);
    if (!facts) throw new Error("no facts");
    expect(await personProposals(db, actor, a.id, facts)).toMatchObject([
      { author: actor.name, text: "ECG : 16/01/2027, du 06/02/2027 au 07/02/2027." },
    ]);
  });

  it("somebody unknown: nobody is noted", async () => {
    const a = await volunteer("Aaa");
    await expect(
      noteProposal(db, actor, { referenceId: ecg.id, personIds: [a.id, "nobody"], dates }),
    ).rejects.toThrow("La liste a changé. Recharge la page.");
    expect(await db.personComment.count()).toBe(0);
  });
});
