import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  addTrainingDateAction,
  cancelTrainingDateAction,
  editTrainingDateAction,
  moveRegistrationAction,
  validateTrainingAction,
} from "@/app/(app)/formations/actions";
import { loadActor } from "@/server/auth/loadActor";
import type * as DbModule from "@/server/db";
import type { Actor } from "@/server/policy/types";
import {
  addTrainingDate,
  cancelTrainingDate,
  editTrainingDate as editSeen,
  moveRegistration,
  trainingDates,
  validateTraining as validateSeen,
} from "@/server/services/trainingDates";
import { earlyPurge } from "@/server/services/purge";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import {
  cancelTrainingRecord as cancelSeen,
  recordTrainingGroup,
  entryCandidates,
  sessionDetail,
  setTrainingResults as setSeen,
} from "@/server/services/trainings";
import { makePerson, makeReference, makeUser, seenLine, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

// The actions run for real, only the session cookie and the page cache are replaced.
const signedIn = vi.hoisted(() => ({ userId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/auth/actor", () => ({
  getActor: () => loadActor(getTestDb(), signedIn.userId),
}));

const db = getTestDb();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const today = d("2026-11-06");
const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
const details = { endDate: null, place: null, pegassUrl: null };
let actor: Actor;

beforeAll(async () => {
  // An active account without any function: the rights every account has.
  const user = await makeUser(db);
  signedIn.userId = user.id;
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
});

const person = (over: Parameters<typeof makePerson>[1] = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...over });

async function register(referenceId: string, day: string | null, personIds: string[]) {
  const input = {
    referenceId,
    date: day ? d(day) : null,
    result: "REGISTERED" as const,
    personIds,
  };
  let r = await recordTrainingGroup(db, actor, input, today);
  if (!r.saved)
    r = await recordTrainingGroup(db, actor, { ...input, acceptedWarnings: r.warningsKey }, today);
  if (!r.saved) throw new Error("not saved");
  return r.recordIds;
}

/** One person registered on a day, with a request. */
async function registered(day = "2026-12-12", wish = true) {
  const reference = await makeReference(db);
  const p = await person();
  if (wish) await db.trainingWish.create({ data: { personId: p.id, referenceId: reference.id } });
  const [recordId = ""] = await register(reference.id, day, [p.id]);
  return { reference, person: p, recordId };
}

const line = (id: string) =>
  db.trainingRecord.findUniqueOrThrow({ where: { id }, include: { session: true } });
const wishOf = (personId: string) => db.trainingWish.findFirstOrThrow({ where: { personId } });
const sessionsOf = (referenceId: string) =>
  db.trainingSession.findMany({ where: { referenceId }, orderBy: { createdAt: "asc" } });

// Writes from a page loaded just before: what it displayed is what is stored.
type Input<F extends (...args: never[]) => unknown> = Parameters<F>[2];
type Unseen<T, K extends string> = T extends unknown ? Omit<T, K> : never;
const seenDate = async (recordId: string) => {
  const row = await db.trainingRecord.findUnique({
    where: { id: recordId },
    include: { session: true },
  });
  return row?.session?.startDate ?? row?.date ?? null;
};
const validateTraining = async (
  ...[, , input, day]: [
    typeof db,
    Actor,
    Unseen<Input<typeof validateSeen>, "seenDate">,
    Date | undefined,
  ]
) => validateSeen(db, actor, { ...input, seenDate: await seenDate(input.recordId) }, day);
const cancelTrainingRecord = async (
  ...[, , input, day]: [
    typeof db,
    Actor,
    Unseen<Input<typeof cancelSeen>, "seenDate" | "seenResult">,
    Date | undefined,
  ]
) => cancelSeen(db, actor, { ...input, ...(await seenLine(db, input.recordId)) }, day);
const seenSession = async (id: string) => {
  const { startDate, endDate, place, pegassUrl } = await db.trainingSession.findUniqueOrThrow({
    where: { id },
  });
  return { startDate, endDate, place, pegassUrl };
};
const editTrainingDate = async (
  _db: typeof db,
  _actor: Actor,
  input: Unseen<Input<typeof editSeen>, "seen">,
) => editSeen(db, actor, { ...input, seen: await seenSession(input.sessionId) });
const setTrainingResults = async (
  _db: typeof db,
  _actor: Actor,
  { recordIds, ...input }: Unseen<Input<typeof setSeen>, "lines"> & { recordIds: string[] },
  day: Date,
) => {
  const rows = await db.trainingRecord.findMany({
    where: { id: { in: recordIds } },
    include: { session: true },
  });
  const lines = rows.map((r) => ({
    id: r.id,
    seenResult: r.result,
    seenDate: r.session?.startDate ?? r.date,
  }));
  return setSeen(db, actor, { ...input, lines }, day);
};

describe("a date", () => {
  it("reuses the live date of the same day", async () => {
    const reference = await makeReference(db);
    const input = { referenceId: reference.id, startDate: d("2026-12-12"), ...details };
    const first = await addTrainingDate(db, actor, input);
    expect(first.existed).toBe(false);
    expect(await addTrainingDate(db, actor, input)).toEqual({ id: first.id, existed: true });
    await cancelTrainingDate(db, actor, { sessionId: first.id, reason: "Essai (fictif)" });
    const [a, b] = await Promise.all([
      addTrainingDate(db, actor, input),
      addTrainingDate(db, actor, input),
    ]);
    expect(a.id).not.toBe(first.id);
    expect(b.id).toBe(a.id);
    expect([a.existed, b.existed].sort()).toEqual([false, true]);
    expect(await sessionsOf(reference.id)).toHaveLength(2);
  });

  it("refuses an end before the start and a function", async () => {
    const reference = await makeReference(db);
    const fn = await makeReference(db, { kind: "FUNCTION" });
    const add = (referenceId: string, endDate: Date | null) =>
      addTrainingDate(db, actor, { ...details, referenceId, startDate: d("2026-12-12"), endDate });
    await expect(add(reference.id, d("2026-12-11"))).rejects.toThrow(/avant la date de début/);
    await expect(add(fn.id, null)).rejects.toThrow(/Choisis une formation/);
  });

  it("moves with its registered people, unless a result or another date is in the way", async () => {
    const { reference, recordId, person: p } = await registered("2026-12-12");
    const sessionId = (await line(recordId)).sessionId ?? "";
    const edit = (startDate: string, place: string | null = "Salle (fictive)") =>
      editTrainingDate(db, actor, { ...details, sessionId, startDate: d(startDate), place });
    await edit("2026-12-19");
    const moved = await line(recordId);
    expect([iso(moved.date), moved.sessionId, moved.place]).toEqual([
      "2026-12-19",
      sessionId,
      "Salle (fictive)",
    ]);
    await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2027-01-09"),
    });
    await expect(edit("2027-01-09")).rejects.toThrow("Cette formation a déjà une date ce jour-là.");
    const other = await person();
    const [second = ""] = await register(reference.id, "2026-12-19", [other.id]);
    await validateTraining(db, actor, { recordId: second, outcome: "ABSENT" }, d("2026-12-19"));
    await expect(edit("2026-12-20")).rejects.toThrow(/résultat est déjà saisi/);
    // The place can still change.
    await edit("2026-12-19", "Autre salle (fictive)");
    expect((await line(recordId)).place).toBe("Autre salle (fictive)");
    expect((await wishOf(p.id)).sessionId).toBe(sessionId);
  });
});

describe("registering", () => {
  it("a free date registers people", async () => {
    const reference = await makeReference(db);
    const [a, b] = [await person(), await person()];
    await db.trainingWish.create({ data: { personId: a.id, referenceId: reference.id } });
    const ids = await register(reference.id, "2026-12-12", [a.id, b.id]);
    const sessions = await sessionsOf(reference.id);
    expect(sessions).toHaveLength(1);
    for (const id of ids) expect((await line(id)).sessionId).toBe(sessions[0]?.id);
    const wishes = await db.trainingWish.findMany({ where: { referenceId: reference.id } });
    expect(wishes.map((w) => [w.personId, w.status, w.sessionId])).toEqual([
      [a.id, "SCHEDULED", sessions[0]?.id],
    ]);
  });

  it("dates the undated registration, skips who is already registered, says so", async () => {
    const reference = await makeReference(db, { code: "PSE_T" });
    const [a, b] = [await person({ firstName: "Alix" }), await person()];
    const [undated] = await register(reference.id, null, [a.id]);
    expect(await register(reference.id, "2027-01-12", [a.id])).toEqual([undated]);
    const input = {
      referenceId: reference.id,
      date: d("2027-01-12"),
      result: "REGISTERED" as const,
      personIds: [a.id, b.id],
    };
    const warned = await recordTrainingGroup(db, actor, input, today);
    if (warned.saved) throw new Error("saved");
    expect(warned.warnings.map((w) => [w.code, w.message])).toEqual([
      ["ALREADY_REGISTERED", "Alix Fictif est déjà inscrit(e) en PSE_T le 12/01/2027."],
    ]);
    expect(await register(reference.id, "2027-01-12", [a.id, b.id])).toHaveLength(1);
    await expect(register(reference.id, "2027-01-12", [a.id, b.id])).rejects.toThrow(
      "Ces personnes sont déjà inscrites à cette date.",
    );
    expect(await db.trainingRecord.count({ where: { referenceId: reference.id } })).toBe(2);
  });

  it("two simultaneous registrations write one line", async () => {
    const reference = await makeReference(db);
    const p = await person();
    const results = await Promise.allSettled([
      register(reference.id, "2026-12-12", [p.id]),
      register(reference.id, "2026-12-12", [p.id]),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.trainingRecord.count({ where: { personId: p.id } })).toBe(1);
  });

  it("a person archived since the screen was opened is refused; one who left is announced", async () => {
    const { reference, recordId, person: p } = await registered();
    await db.person.update({ where: { id: p.id }, data: { archivedAt: new Date() } });
    const refusal = "Une fiche est archivée. Recharge la page.";
    await expect(register(reference.id, "2027-02-01", [p.id])).rejects.toThrow(refusal);
    await expect(
      moveRegistration(db, actor, { recordId, day: d("2027-02-01") }, today),
    ).rejects.toThrow(refusal);
    expect(await sessionsOf(reference.id)).toHaveLength(1);
    const gone = await person({ status: "LEFT", leftAt: d("2026-11-01") });
    const r = await recordTrainingGroup(
      db,
      actor,
      {
        referenceId: reference.id,
        date: d("2026-12-12"),
        result: "REGISTERED",
        personIds: [gone.id],
        acceptedWarnings: "",
      },
      today,
    );
    expect(!r.saved && r.warnings.map((w) => w.code)).toEqual(["NOT_PRESENT"]);
  });

  it("joining a date twice, or a cancelled date, is refused", async () => {
    const reference = await makeReference(db);
    const p = await person();
    const wish = await db.trainingWish.create({
      data: { personId: p.id, referenceId: reference.id },
    });
    const { id: sessionId } = await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2026-12-12"),
    });
    const join = () =>
      recordTrainingGroup(
        db,
        actor,
        {
          referenceId: reference.id,
          sessionId,
          date: null,
          result: "REGISTERED",
          personIds: [p.id],
        },
        today,
      );
    expect(await join()).toMatchObject({ saved: true });
    expect(await wishOf(p.id)).toMatchObject({ id: wish.id, status: "SCHEDULED", sessionId });
    await expect(join()).rejects.toThrow("Ces personnes sont déjà inscrites à cette date.");
    await cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" });
    await expect(join()).rejects.toThrow("Cette date est annulée.");
  });
});

describe("the result", () => {
  it("validates: same expiry as before, request closed or reopened", async () => {
    const reference = await makeReference(db, { validityMonths: 12, expiresEndOfYear: true });
    const people = [await person(), await person(), await person()];
    for (const p of people)
      await db.trainingWish.create({ data: { personId: p.id, referenceId: reference.id } });
    const [passed = "", failed = "", absent = ""] = await register(
      reference.id,
      "2026-10-10",
      people.map((p) => p.id),
    );
    await expect(
      validateTraining(
        db,
        actor,
        { recordId: passed, outcome: "PASSED", date: d("2026-11-07") },
        today,
      ),
    ).rejects.toThrow("La date d'obtention ne peut pas être dans le futur.");
    await validateTraining(
      db,
      actor,
      { recordId: passed, outcome: "PASSED", date: d("2026-10-11") },
      today,
    );
    await validateTraining(db, actor, { recordId: failed, outcome: "FAILED" }, today);
    await validateTraining(db, actor, { recordId: absent, outcome: "ABSENT" }, today);
    const rows = await Promise.all([passed, failed, absent].map(line));
    expect(rows.map((r) => [r.result, iso(r.date), iso(r.expiresAt)])).toEqual([
      ["PASSED", "2026-10-11", "2027-12-31"],
      ["FAILED", "2026-10-10", null],
      ["ABSENT", "2026-10-10", null],
    ]);
    const wishes = await Promise.all(people.map((p) => wishOf(p.id)));
    expect(wishes.map((w) => w.status)).toEqual(["DONE", "OPEN", "OPEN"]);
    expect(wishes.slice(1).map((w) => w.sessionId)).toEqual([null, null]);
    await expect(
      validateTraining(db, actor, { recordId: failed, outcome: "ABSENT" }, today),
    ).rejects.toThrow("Ce résultat est déjà saisi. Recharge la page.");
  });

  it("two simultaneous validations write one result", async () => {
    const { recordId } = await registered("2026-10-10");
    const results = await Promise.allSettled([
      validateTraining(db, actor, { recordId, outcome: "FAILED" }, today),
      validateTraining(db, actor, { recordId, outcome: "ABSENT" }, today),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.auditLog.count({ where: { entityId: recordId, field: "result" } })).toBe(1);
  });

  it("a failure or an absence without a date asks for it, on every path", async () => {
    const reference = await makeReference(db);
    const p = await person();
    const ask = "Indique la date de la formation.";
    for (const outcome of ["FAILED", "ABSENT"] as const) {
      const [recordId = ""] = await register(reference.id, null, [p.id]);
      await expect(validateTraining(db, actor, { recordId, outcome }, today)).rejects.toThrow(ask);
      await expect(
        setTrainingResults(
          db,
          actor,
          { recordIds: [recordId], result: outcome, date: null },
          today,
        ),
      ).rejects.toThrow(ask);
      await expect(
        recordTrainingGroup(
          db,
          actor,
          { referenceId: reference.id, date: null, result: outcome, personIds: [p.id] },
          today,
        ),
      ).rejects.toThrow(ask);
      expect(await line(recordId)).toMatchObject({ result: "REGISTERED", date: null });
      await expect(
        validateTraining(db, actor, { recordId, outcome, date: d("2026-11-07") }, today),
      ).rejects.toThrow("La date de la formation ne peut pas être dans le futur.");
      await validateTraining(db, actor, { recordId, outcome, date: d("2026-09-01") }, today);
      expect(await line(recordId)).toMatchObject({ result: outcome, date: d("2026-09-01") });
    }
  });

  it("a deleted person or line gives a sentence, without a name", async () => {
    const { recordId, person: p } = await registered();
    await db.person.delete({ where: { id: p.id } });
    const message = "Ligne introuvable. Recharge la page.";
    await expect(
      validateTraining(db, actor, { recordId, outcome: "FAILED" }, today),
    ).rejects.toThrow(message);
    await expect(
      moveRegistration(db, actor, { recordId, day: d("2027-01-01") }, today),
    ).rejects.toThrow(message);
    await expect(
      cancelTrainingRecord(db, actor, { recordId, reason: "Essai (fictif)" }, today),
    ).rejects.toThrow(message);
  });

  it("an erasure at the same moment ends with a sentence, never with a deadlock", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const { reference, recordId, person: p } = await registered("2026-10-10");
      const sessionId = (await line(recordId)).sessionId ?? "";
      const write = [
        () => validateTraining(db, actor, { recordId, outcome: "FAILED" }, today),
        () => moveRegistration(db, actor, { recordId, day: d("2027-01-09") }, today),
        () => cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" }),
      ][i % 3];
      const results = await Promise.allSettled([
        write?.(),
        db.person.delete({ where: { id: p.id } }),
      ]);
      for (const r of results)
        if (r.status === "rejected") outcomes.push((r.reason as Error).message);
      expect(await db.trainingRecord.count({ where: { referenceId: reference.id } })).toBe(0);
    }
    for (const message of outcomes) expect(message).toMatch(/introuvable\. Recharge la page\.$/);
  });

  it("bulk results reopen the request, move a registration, never touch a cancelled date", async () => {
    const { reference, recordId, person: p } = await registered("2026-10-10");
    const set = (result: "ABSENT" | "REGISTERED" | "PASSED", date: string | null) =>
      setTrainingResults(
        db,
        actor,
        { recordIds: [recordId], result, date: date ? d(date) : null },
        today,
      );
    await set("ABSENT", null);
    expect((await wishOf(p.id)).status).toBe("OPEN");
    await set("REGISTERED", "2027-01-09");
    const moved = await line(recordId);
    expect([iso(moved.date), iso(moved.session?.startDate)]).toEqual(["2027-01-09", "2027-01-09"]);
    expect(await wishOf(p.id)).toMatchObject({ status: "SCHEDULED", sessionId: moved.sessionId });
    expect(await sessionsOf(reference.id)).toHaveLength(2);
    await db.trainingRecord.update({ where: { id: recordId }, data: { result: "ABSENT" } });
    await cancelTrainingDateRow(moved.sessionId ?? "");
    await expect(set("REGISTERED", null)).rejects.toThrow("Cette date est annulée.");
  });

  it("cancelling a registration reopens the request", async () => {
    const { recordId, person: p } = await registered();
    await cancelTrainingRecord(db, actor, { recordId, reason: "Erreur (fictif)" }, today);
    expect(await wishOf(p.id)).toMatchObject({ status: "OPEN", sessionId: null });
  });

  it("the request follows the other date when one registration of two ends", async () => {
    const { reference, recordId, person: p } = await registered("2026-10-10");
    const [other = ""] = await register(reference.id, "2026-12-12", [p.id]);
    await validateTraining(db, actor, { recordId, outcome: "FAILED" }, today);
    expect(await wishOf(p.id)).toMatchObject({
      status: "SCHEDULED",
      sessionId: (await line(other)).sessionId,
    });
  });
});

describe("a stale page", () => {
  const CHANGED = "Cette date a changé. Recharge la page.";
  const MOVED = "La date de cette personne a changé. Recharge la page.";
  const messages = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : []));

  it("« Modifier la date » refuses what changed since the dialog opened, and writes nothing", async () => {
    const { recordId } = await registered("2026-12-12");
    const sessionId = (await line(recordId)).sessionId ?? "";
    const seen = await seenSession(sessionId);
    const stored = async () => (await line(recordId)).session;
    const audits = () => db.auditLog.count({ where: { entityId: { in: [sessionId, recordId] } } });
    const before = [await stored(), await audits()];
    for (const stale of [
      { startDate: d("2026-12-11") },
      { endDate: d("2026-12-13") },
      { place: "Salle (fictive)" },
      { pegassUrl: "https://exemple.test/a" },
    ])
      await expect(
        editSeen(db, actor, {
          ...details,
          sessionId,
          startDate: d("2026-12-19"),
          seen: { ...seen, ...stale },
        }),
      ).rejects.toThrow(CHANGED);
    expect([await stored(), await audits()]).toEqual(before);

    const edit = (place: string) =>
      editSeen(db, actor, { ...details, sessionId, startDate: d("2026-12-12"), place, seen });
    const results = await Promise.allSettled([edit("Salle A"), edit("Salle B")]);
    expect(messages(results)).toEqual([CHANGED]);
    const winner = results[0].status === "fulfilled" ? "Salle A" : "Salle B";
    expect((await stored())?.place).toBe(winner);
  });

  it("taking somebody off refuses a line that got a result or another day, and writes nothing", async () => {
    const remove = (recordId: string, seenDate: string, seenResult: "REGISTERED" | "ABSENT") =>
      cancelSeen(
        db,
        actor,
        { recordId, reason: "Essai (fictif)", seenDate: d(seenDate), seenResult },
        today,
      );
    const moved = await registered("2026-12-12");
    await moveRegistration(db, actor, { recordId: moved.recordId, day: d("2027-01-09") }, today);
    const entered = await registered("2026-10-10");
    await validateTraining(db, actor, { recordId: entered.recordId, outcome: "ABSENT" }, today);
    const ids = [moved.recordId, entered.recordId];
    const state = () =>
      Promise.all([
        db.trainingRecord.findMany({ where: { id: { in: ids } }, orderBy: { id: "asc" } }),
        db.trainingWish.findMany({
          where: { personId: { in: [moved.person.id, entered.person.id] } },
          orderBy: { id: "asc" },
        }),
        db.auditLog.count({ where: { entityId: { in: ids } } }),
      ]);
    const before = await state();
    await expect(remove(moved.recordId, "2026-12-12", "REGISTERED")).rejects.toThrow(
      /^La date de .* a changé\. Recharge la page\.$/,
    );
    await expect(remove(entered.recordId, "2026-10-10", "REGISTERED")).rejects.toThrow(
      /^Un résultat a changé : .* Recharge la page\.$/,
    );
    expect(await state()).toEqual(before);

    // As the page shows them now, both can go: the new day, and a result entered by mistake.
    await remove(moved.recordId, "2027-01-09", "REGISTERED");
    await remove(entered.recordId, "2026-10-10", "ABSENT");
    for (const id of ids) expect((await line(id)).cancelledAt).not.toBeNull();
  });

  it("a bulk result refuses the whole batch when one line changed, naming her on the screen only", async () => {
    const reference = await makeReference(db);
    const people = [
      await person({ firstName: "Ondine", lastName: "Marelle" }),
      await person({ firstName: "Basile", lastName: "Fictif" }),
    ];
    const ids = await register(
      reference.id,
      "2026-10-10",
      people.map((p) => p.id),
    );
    const [first = "", second = ""] = ids;
    const set = (result: "PASSED" | "FAILED", seenResult: "REGISTERED" | "FAILED") =>
      setSeen(
        db,
        actor,
        {
          lines: ids.map((id) => ({ id, seenResult, seenDate: d("2026-10-10") })),
          result,
          date: null,
        },
        today,
      );
    await validateTraining(db, actor, { recordId: first, outcome: "ABSENT" }, today);
    await expect(set("PASSED", "REGISTERED")).rejects.toThrow(
      "Un résultat a changé : Ondine M. Recharge la page.",
    );
    expect([(await line(first)).result, (await line(second)).result]).toEqual([
      "ABSENT",
      "REGISTERED",
    ]);
    const [{ n } = { n: 0n }] = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM audit_logs
      WHERE concat(old_value::text, new_value::text) LIKE '%Ondine%'`;
    expect(Number(n)).toBe(0);

    await validateTraining(db, actor, { recordId: second, outcome: "FAILED" }, today);
    await expect(set("PASSED", "REGISTERED")).rejects.toThrow(
      /^Un résultat a changé : (Ondine M\., Basile F\.|Basile F\., Ondine M\.) Recharge la page\.$/,
    );
  });

  it("two simultaneous bulk results: one is written; a correction of a result seen still works", async () => {
    const { recordId } = await registered("2026-10-10");
    const set = (
      result: "PASSED" | "FAILED" | "ABSENT",
      seenResult: Awaited<ReturnType<typeof line>>["result"],
    ) =>
      setSeen(
        db,
        actor,
        {
          lines: [{ id: recordId, seenResult, seenDate: d("2026-10-10") }],
          result,
          date: null,
        },
        today,
      );
    const results = await Promise.allSettled([
      set("PASSED", "REGISTERED"),
      set("FAILED", "REGISTERED"),
    ]);
    expect(messages(results)).toEqual([expect.stringMatching(/^Un résultat a changé : /)]);
    await set("ABSENT", (await line(recordId)).result);
    expect((await line(recordId)).result).toBe("ABSENT");
  });

  it("a bulk result refuses the whole batch when one line moved to another date", async () => {
    const reference = await makeReference(db);
    const people = [
      await person({ firstName: "Ondine", lastName: "Marelle" }),
      await person({ firstName: "Basile", lastName: "Fictif" }),
    ];
    const ids = await register(
      reference.id,
      "2026-10-10",
      people.map((p) => p.id),
    );
    const [first = "", second = ""] = ids;
    const set = (seenDate: Date | null) =>
      setSeen(
        db,
        actor,
        {
          lines: ids.map((id) => ({ id, seenResult: "REGISTERED" as const, seenDate })),
          result: "PASSED",
          date: null,
        },
        today,
      );
    const results = async () => [(await line(first)).result, (await line(second)).result];
    // The page is open on the 10th; somebody else moves one person.
    await moveRegistration(db, actor, { recordId: first, day: d("2026-10-17") }, today);
    await expect(set(d("2026-10-10"))).rejects.toThrow(
      /^La date de Ondine M\. a changé\. Recharge la page\.$/,
    );
    await expect(set(null)).rejects.toThrow(
      /^La date de Basile F\., Ondine M\. a changé\. Recharge la page\.$/,
    );
    expect(await results()).toEqual(["REGISTERED", "REGISTERED"]);
    await moveRegistration(db, actor, { recordId: second, day: d("2026-10-17") }, today);
    await set(d("2026-10-17"));
    expect(await results()).toEqual(["PASSED", "PASSED"]);
  });

  it("« Valider » and the matrix refuse a line that moved", async () => {
    const { recordId } = await registered("2026-10-10");
    const pass = (seen: string | null) =>
      validateSeen(
        db,
        actor,
        {
          recordId,
          outcome: "PASSED",
          date: d("2026-10-10"),
          seenDate: seen ? d(seen) : null,
        },
        today,
      );
    await expect(pass(null)).rejects.toThrow(MOVED);
    await expect(pass("2026-10-11")).rejects.toThrow(MOVED);
    await expect(
      setSeen(
        db,
        actor,
        {
          lines: [{ id: recordId, seenResult: "REGISTERED", seenDate: d("2026-10-11") }],
          result: "PASSED",
          date: null,
        },
        today,
      ),
    ).rejects.toThrow(/^La date de .+ a changé\. Recharge la page\.$/);
    expect((await line(recordId)).result).toBe("REGISTERED");

    const [validated, moved] = await Promise.allSettled([
      pass("2026-10-10"),
      moveRegistration(db, actor, { recordId, day: d("2026-10-17") }, today),
    ]);
    expect(messages([validated, moved])).toEqual([
      validated.status === "rejected" ? MOVED : "Ce résultat est déjà saisi. Recharge la page.",
    ]);
  });

  it("a line attached to a date without a day of its own is not a moved line", async () => {
    const undated = async () => {
      const made = await registered("2026-11-02");
      await db.trainingRecord.update({ where: { id: made.recordId }, data: { date: null } });
      return made;
    };
    // The fiche and the matrix show no day for these lines, the page of the date shows its own.
    const { recordId } = await undated();
    await validateSeen(
      db,
      actor,
      { recordId, outcome: "PASSED", date: d("2026-11-02"), seenDate: null },
      today,
    );
    expect(await line(recordId)).toMatchObject({ result: "PASSED" });
    const matrix = await undated();
    const absent = (id: string, seenDate: Date | null) =>
      setSeen(
        db,
        actor,
        { lines: [{ id, seenResult: "REGISTERED", seenDate }], result: "ABSENT", date: null },
        today,
      );
    await absent(matrix.recordId, null);
    expect(iso((await line(matrix.recordId)).date)).toBe("2026-11-02");
    // Shown without a day, dated since: moved.
    const moved = await registered("2026-11-02");
    await expect(absent(moved.recordId, null)).rejects.toThrow(/a changé. Recharge la page/);
  });

  it("registering on a date refuses a day that is no longer the one shown", async () => {
    const { reference, recordId } = await registered("2026-12-12");
    const sessionId = (await line(recordId)).sessionId ?? "";
    await editTrainingDate(db, actor, { ...details, sessionId, startDate: d("2026-12-19") });
    const [a, b] = [await person(), await person()];
    // « À inscrire » and the page of a date send the same input.
    const enter = (personId: string, seen: string, result: "REGISTERED" | "PASSED") =>
      recordTrainingGroup(
        db,
        actor,
        {
          referenceId: reference.id,
          sessionId,
          seenDate: d(seen),
          date: null,
          result,
          personIds: [personId],
        },
        d("2026-12-20"),
      );
    for (const result of ["REGISTERED", "PASSED"] as const)
      await expect(enter(a.id, "2026-12-12", result)).rejects.toThrow(
        "Cette date a changé. Recharge la page.",
      );
    expect(await db.trainingRecord.count({ where: { personId: a.id } })).toBe(0);
    expect(await sessionsOf(reference.id)).toHaveLength(1);
    expect(await enter(b.id, "2026-12-19", "PASSED")).toMatchObject({ saved: true });
  });

  it("the page may show the day of the date or that of the line", async () => {
    // Imported on the second day of a date.
    for (const seen of ["2026-10-10", "2026-10-11"]) {
      const { recordId } = await registered("2026-10-10");
      await db.trainingRecord.update({
        where: { id: recordId },
        data: { date: d("2026-10-11") },
      });
      await validateSeen(db, actor, { recordId, outcome: "ABSENT", seenDate: d(seen) }, today);
      expect((await line(recordId)).result).toBe("ABSENT");
    }
  });

  it("no failure nor absence before the first day, on every path; a pass stays possible", async () => {
    const NOT_YET = "Cette formation n'a pas encore eu lieu. Change d'abord la date.";
    const { reference, recordId } = await registered("2026-11-07");
    for (const outcome of ["FAILED", "ABSENT"] as const) {
      for (const date of [null, d("2026-10-01")]) {
        await expect(
          validateTraining(db, actor, { recordId, outcome, date }, today),
        ).rejects.toThrow(NOT_YET);
        await expect(
          setTrainingResults(db, actor, { recordIds: [recordId], result: outcome, date }, today),
        ).rejects.toThrow(NOT_YET);
      }
      await expect(
        recordTrainingGroup(
          db,
          actor,
          {
            referenceId: reference.id,
            date: d("2026-11-07"),
            result: outcome,
            personIds: [(await person()).id],
          },
          today,
        ),
      ).rejects.toThrow(NOT_YET);
    }
    expect((await line(recordId)).result).toBe("REGISTERED");
    // The first day itself is enough.
    const { recordId: now } = await registered("2026-11-06");
    await validateTraining(db, actor, { recordId: now, outcome: "FAILED" }, today);
    await validateTraining(
      db,
      actor,
      { recordId, outcome: "PASSED", date: d("2026-11-01") },
      today,
    );
    expect((await line(recordId)).result).toBe("PASSED");
  });
});

/** Cancels a date as the old version did: its lines stay live. */
const cancelTrainingDateRow = (id: string) =>
  db.trainingSession.update({
    where: { id },
    data: { cancelledAt: new Date(), cancelReason: "Ancienne version (fictif)" },
  });

describe("moving", () => {
  it("moves a registration", async () => {
    const { reference, recordId, person: p } = await registered("2026-12-12");
    const before = await line(recordId);
    await moveRegistration(db, actor, { recordId, day: d("2027-01-09") }, today);
    const after = await line(recordId);
    expect(after.sessionId).not.toBe(before.sessionId);
    expect([after.result, iso(after.date), iso(after.session?.startDate)]).toEqual([
      "REGISTERED",
      "2027-01-09",
      "2027-01-09",
    ]);
    expect((await wishOf(p.id)).sessionId).toBe(after.sessionId);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entityId: recordId, field: "date" },
    });
    expect([audit.oldValue, audit.newValue]).toEqual([
      "2026-12-12T00:00:00.000Z",
      "2027-01-09T00:00:00.000Z",
    ]);
    // Already registered there by another line: refused, nothing written.
    const [other = ""] = await register(reference.id, "2027-02-06", [p.id]);
    await expect(
      moveRegistration(db, actor, { recordId: other, day: d("2027-01-09") }, today),
    ).rejects.toThrow("Cette personne est déjà inscrite à cette date.");
  });

  it("refuses when the date is no longer the one the page displayed", async () => {
    const { recordId } = await registered("2026-12-12");
    const move = (seenDate: Date | null) =>
      moveRegistration(db, actor, { recordId, day: d("2027-01-09"), seenDate }, today);
    for (const seen of [d("2026-12-05"), null])
      await expect(move(seen)).rejects.toThrow(
        "La date de cette personne a changé. Recharge la page.",
      );
    await move(d("2026-12-12"));
    expect(iso((await line(recordId)).date)).toBe("2027-01-09");
  });

  it("a line to confirm becomes a registration; a result does not move", async () => {
    const reference = await makeReference(db);
    const p = await person();
    const row = await db.trainingRecord.create({
      data: { personId: p.id, referenceId: reference.id, result: "TO_CONFIRM" },
    });
    await moveRegistration(db, actor, { recordId: row.id, day: d("2026-10-20") }, today);
    expect((await line(row.id)).result).toBe("REGISTERED");
    await validateTraining(db, actor, { recordId: row.id, outcome: "ABSENT" }, today);
    await expect(
      moveRegistration(db, actor, { recordId: row.id, day: d("2027-01-09") }, today),
    ).rejects.toThrow("Ce résultat est déjà saisi. Recharge la page.");
  });
});

describe("moving inside a date of several days", () => {
  const HERE = "Cette personne est déjà inscrite à cette date. Choisis un autre jour.";

  async function weekend() {
    const reference = await makeReference(db);
    const p = await person();
    const { id } = await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2026-12-12"),
      endDate: d("2026-12-13"),
    });
    const [recordId = ""] = await register(reference.id, "2026-12-12", [p.id]);
    return { reference, person: p, recordId, id };
  }

  it("goes to the other live date that starts on this day", async () => {
    for (const path of ["move", "matrix"] as const) {
      const { reference, recordId } = await weekend();
      const other = await addTrainingDate(db, actor, {
        ...details,
        referenceId: reference.id,
        startDate: d("2026-12-13"),
      });
      if (path === "move")
        await moveRegistration(db, actor, { recordId, day: d("2026-12-13") }, today);
      else
        await setTrainingResults(
          db,
          actor,
          { recordIds: [recordId], result: "REGISTERED", date: d("2026-12-13") },
          today,
        );
      expect(await line(recordId)).toMatchObject({ sessionId: other.id, date: d("2026-12-13") });
    }
  });

  it("the second day of her own date moves nobody, and says so", async () => {
    const { recordId, id } = await weekend();
    await expect(
      moveRegistration(db, actor, { recordId, day: d("2026-12-13") }, today),
    ).rejects.toThrow(HERE);
    await expect(
      setTrainingResults(
        db,
        actor,
        { recordIds: [recordId], result: "REGISTERED", date: d("2026-12-13") },
        today,
      ),
    ).rejects.toThrow(HERE);
    await expect(
      moveRegistration(db, actor, { recordId, day: d("2026-12-12") }, today),
    ).rejects.toThrow(HERE);
    expect(await line(recordId)).toMatchObject({ sessionId: id, date: d("2026-12-12") });
  });

  it("a registration from the page of a date also joins the other one", async () => {
    const { reference, id } = await weekend();
    const other = await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2026-12-13"),
    });
    const r = await recordTrainingGroup(
      db,
      actor,
      {
        referenceId: reference.id,
        date: d("2026-12-13"),
        result: "REGISTERED",
        personIds: [(await person()).id],
        sessionId: id,
      },
      today,
    );
    expect(r.saved && (await line(r.recordIds[0] ?? "")).sessionId).toBe(other.id);
  });

  it("somebody whose line has the second day is already registered on the date", async () => {
    const { reference, person: p, recordId } = await weekend();
    // As the old version could write it.
    await db.trainingRecord.update({ where: { id: recordId }, data: { date: d("2026-12-13") } });
    await expect(register(reference.id, "2026-12-12", [p.id])).rejects.toThrow(
      "Ces personnes sont déjà inscrites à cette date.",
    );
    const [other = ""] = await register(reference.id, "2027-01-09", [p.id]);
    await expect(
      moveRegistration(db, actor, { recordId: other, day: d("2026-12-12") }, today),
    ).rejects.toThrow("Cette personne est déjà inscrite à cette date.");
  });
});

describe("imported duplicates", () => {
  it("a change of day keeps one registration per person, the other is cancelled and traced", async () => {
    const { reference, recordId, person: p } = await registered("2026-12-12");
    const other = await person();
    const imported = (personId: string) =>
      db.trainingRecord.create({
        data: { personId, referenceId: reference.id, date: d("2026-12-19") },
      });
    const [twin, alone] = [await imported(p.id), await imported(other.id)];
    const sessionId = (await line(recordId)).sessionId ?? "";
    await editTrainingDate(db, actor, { ...details, sessionId, startDate: d("2026-12-19") });
    const live = await db.trainingRecord.findMany({
      where: { referenceId: reference.id, cancelledAt: null },
      orderBy: { createdAt: "asc" },
    });
    expect(live.map((r) => [r.id, r.sessionId])).toEqual([
      [recordId, sessionId],
      [alone.id, sessionId],
    ]);
    expect((await line(twin.id)).cancelReason).toBe("Inscription en double sur cette date");
    expect(await db.auditLog.count({ where: { entityId: twin.id, action: "CANCEL" } })).toBe(1);
    expect((await wishOf(p.id)).sessionId).toBe(sessionId);
  });

  it("the line that receives a result is never the one cancelled", async () => {
    const { reference, person: p } = await registered("2026-10-10");
    const twin = await db.trainingRecord.create({
      data: { personId: p.id, referenceId: reference.id, date: d("2026-10-10") },
    });
    await validateTraining(db, actor, { recordId: twin.id, outcome: "ABSENT" }, today);
    expect(await line(twin.id)).toMatchObject({ result: "ABSENT", cancelledAt: null });
  });
});

describe("the e-mail to Urgence", () => {
  const notices = () => db.automatedMessage.count({ where: { kind: "URGENCE_NOTICE" } });
  const mails = () => db.outboundMail.count();
  let reference: { id: string; code: string };

  beforeAll(async () => {
    reference = await makeReference(db);
    for (const [key, value] of [
      ["URGENCE_NOTIFY_CODES", [reference.code]],
      ["URGENCE_NOTIFY_RECIPIENTS", ["urgence@exemple.test"]],
    ] as const)
      await db.setting.upsert({
        where: { key },
        create: { key, value: [...value] },
        update: { value: [...value] },
      });
  });

  it("leaves once when « Valider » says passed, never on a refusal, a failure or a second click", async () => {
    const [a, b] = [await person(), await person()];
    const [first = "", second = ""] = await register(reference.id, "2026-10-10", [a.id, b.id]);
    const before = await mails();
    const pass = (date: string) =>
      validateTraining(db, actor, { recordId: first, outcome: "PASSED", date: d(date) }, today);
    await expect(pass("2026-11-07")).rejects.toThrow(/dans le futur/);
    await validateTraining(db, actor, { recordId: second, outcome: "FAILED" }, today);
    expect(await mails()).toBe(before);
    await pass("2026-10-10");
    expect(await mails()).toBe(before + 1);
    await expect(pass("2026-10-10")).rejects.toThrow(/déjà saisi/);
    expect(await mails()).toBe(before + 1);
  });

  it("moving a registration sends nothing, from « Valider » or from the matrix", async () => {
    // Registered with somebody else: the key of the first notice is not hers alone.
    const [first = ""] = await register(reference.id, "2026-12-12", [
      (await person()).id,
      (await person()).id,
    ]);
    const before = [await mails(), await notices()];
    await moveRegistration(db, actor, { recordId: first, day: d("2027-01-09") }, today);
    await setTrainingResults(
      db,
      actor,
      { recordIds: [first], result: "REGISTERED", date: d("2027-01-16") },
      today,
    );
    expect(iso((await line(first)).date)).toBe("2027-01-16");
    expect([await mails(), await notices()]).toEqual(before);
  });
});

describe("accepted warnings", () => {
  it("one entry per line, codes and no name; an erasure leaves nothing", async () => {
    const reference = await makeReference(db);
    const people = [
      await person({ status: "CANDIDATE", nivol: null, firstName: "Zélie", lastName: "Unique" }),
      await person(),
    ];
    const [first = "", second = ""] = await register(
      reference.id,
      "2026-12-12",
      people.map((p) => p.id),
    );
    const accepted = () =>
      db.auditLog.findMany({
        where: { field: "acceptedWarnings", entityId: { in: [first, second] } },
      });
    expect((await accepted()).map((e) => [e.entityId, e.newValue])).toEqual([
      [first, { personId: people[0]?.id, codes: ["NOT_PRESENT"] }],
    ]);
    const mentions = async (text: string) =>
      Number(
        (
          await db.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM audit_logs
            WHERE concat(entity_id, old_value::text, new_value::text) LIKE ${`%${text}%`}`
        )[0]?.n,
      );
    expect(await mentions("Zélie")).toBe(0);
    await earlyPurge(
      db,
      {
        driver: "memory",
        put: () => Promise.resolve(),
        get: () => Promise.reject(new Error("absent")),
        delete: () => Promise.resolve(),
      },
      actor,
      { ref: people[0]?.ref ?? "", reason: "Effacement (fictif)" },
      today,
    );
    expect([await mentions(people[0]?.id ?? "?"), await mentions(first)]).toEqual([0, 0]);
  });
});

describe("cancelling a date", () => {
  it("cancels a date with its registrations and reopens the requests", async () => {
    const { recordId, person: p } = await registered();
    const sessionId = (await line(recordId)).sessionId ?? "";
    const reason = "Formateur absent (fictif)";
    expect(await cancelTrainingDate(db, actor, { sessionId, reason })).toEqual({
      people: 1,
      pseToCheck: 0,
    });
    const row = await line(recordId);
    // One instant for both: `trainingNeeds` recognises a cancelled date by this equality.
    expect(row.cancelledAt).toBeInstanceOf(Date);
    expect(row.cancelledAt?.getTime()).toBe(row.session?.cancelledAt?.getTime());
    expect([row.cancelReason, row.session?.cancelReason]).toEqual([reason, reason]);
    expect(await wishOf(p.id)).toMatchObject({ status: "OPEN", sessionId: null });
    await expect(cancelTrainingDate(db, actor, { sessionId, reason })).rejects.toThrow(
      "Cette date est déjà annulée.",
    );
  });

  it("refuses with a result", async () => {
    const { reference, recordId } = await registered("2026-10-10");
    const [second = ""] = await register(reference.id, "2026-10-10", [(await person()).id]);
    await validateTraining(db, actor, { recordId: second, outcome: "FAILED" }, today);
    const sessionId = (await line(recordId)).sessionId ?? "";
    await expect(
      cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" }),
    ).rejects.toThrow("Un résultat est déjà saisi pour cette date. Tu ne peux plus l'annuler.");
    expect((await line(recordId)).cancelledAt).toBeNull();
  });

  it("a line to confirm blocks a cancellation or another day, with its own sentence", async () => {
    const { reference, recordId } = await registered("2026-10-10");
    const sessionId = (await line(recordId)).sessionId ?? "";
    await db.trainingRecord.create({
      data: {
        personId: (await person()).id,
        referenceId: reference.id,
        sessionId,
        date: d("2026-10-10"),
        result: "TO_CONFIRM",
      },
    });
    await expect(
      cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" }),
    ).rejects.toThrow("Un résultat est à confirmer pour cette date. Saisis-le avant de l'annuler.");
    await expect(
      editTrainingDate(db, actor, { ...details, sessionId, startDate: d("2026-10-17") }),
    ).rejects.toThrow(
      "Un résultat est à confirmer pour cette date. Saisis-le avant de changer le jour.",
    );
  });

  it("« À confirmer » in bulk is refused on a cancelled date", async () => {
    const { recordId } = await registered("2026-10-10");
    await cancelTrainingDateRow((await line(recordId)).sessionId ?? "");
    await expect(
      setTrainingResults(
        db,
        actor,
        { recordIds: [recordId], result: "TO_CONFIRM", date: null },
        today,
      ),
    ).rejects.toThrow("Cette date est annulée.");
  });

  it("finishes a date cancelled by the old version", async () => {
    const { recordId, person: p } = await registered();
    const sessionId = (await line(recordId)).sessionId ?? "";
    const old = await cancelTrainingDateRow(sessionId);
    const again = { sessionId, reason: "Remise à inscrire (fictif)" };
    expect(await cancelTrainingDate(db, actor, again)).toEqual({ people: 1, pseToCheck: 0 });
    const row = await line(recordId);
    expect(row.cancelledAt).toEqual(old.cancelledAt);
    expect(row.session?.cancelReason).toBe("Ancienne version (fictif)");
    expect((await wishOf(p.id)).status).toBe("OPEN");
  });

  it("a registration racing with the cancellation never lands on a cancelled date", async () => {
    for (let i = 0; i < 6; i += 1) {
      const reference = await makeReference(db);
      const p = await person();
      const { id: sessionId } = await addTrainingDate(db, actor, {
        ...details,
        referenceId: reference.id,
        startDate: d("2026-12-12"),
      });
      const cancel = () => cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" });
      const join = () =>
        recordTrainingGroup(
          db,
          actor,
          {
            referenceId: reference.id,
            date: i % 3 === 0 ? d("2026-12-12") : null,
            result: "REGISTERED",
            personIds: [p.id],
            sessionId: i % 3 === 0 ? null : sessionId,
          },
          today,
        );
      const results = await Promise.allSettled(
        i % 2 === 0 ? [cancel(), join()] : [join(), cancel()],
      );
      for (const r of results)
        if (r.status === "rejected") expect(String(r.reason)).toContain("Cette date est annulée.");
      expect(
        await db.trainingRecord.count({
          where: {
            personId: p.id,
            cancelledAt: null,
            session: { cancelledAt: { not: null } },
          },
        }),
      ).toBe(0);
    }
  });
});

describe("the lists", () => {
  it("sorts the dates by their last day, without archived people", async () => {
    const reference = await makeReference(db);
    const [a, archived] = [
      await person({ firstName: "Alix", email: "alix@exemple.fr" }),
      await person(),
    ];
    const add = (startDate: string, endDate: string | null) =>
      addTrainingDate(db, actor, {
        ...details,
        referenceId: reference.id,
        startDate: d(startDate),
        endDate: endDate ? d(endDate) : null,
      });
    const running = await add("2026-11-05", "2026-11-06");
    const waiting = await add("2026-11-04", "2026-11-05");
    const empty = await add("2026-10-01", null);
    const onlyArchived = await add("2026-10-02", null);
    const cancelled = await add("2026-12-24", null);
    await cancelTrainingDate(db, actor, { sessionId: cancelled.id, reason: "Essai (fictif)" });
    await register(reference.id, "2026-11-04", [a.id, archived.id]);
    await register(reference.id, "2026-10-02", [archived.id]);
    await db.person.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const lists = await trainingDates(db, actor, today);
    const mine = (rows: typeof lists.past) =>
      rows.filter((r) => r.referenceId === reference.id).map((r) => r.sessionId);
    expect(mine(lists.upcoming)).toEqual([running.id]);
    expect(mine(lists.toEnter)).toEqual([waiting.id]);
    expect(mine(lists.past)).toEqual([cancelled.id, onlyArchived.id, empty.id]);
    expect(lists.toEnter.find((r) => r.sessionId === waiting.id)?.people).toMatchObject([
      { ref: a.ref, name: "Alix Fictif", email: "alix@exemple.fr", result: "REGISTERED" },
    ]);
    expect(lists.past.find((r) => r.sessionId === cancelled.id)?.cancelReason).toBe(
      "Essai (fictif)",
    );
    expect(lists.upcoming.find((r) => r.sessionId === running.id)?.cancelReason).toBeNull();
  });

  it("names the archived people a date still holds, and cancels as many as it says", async () => {
    const reference = await makeReference(db);
    const [here, gone, unattached, elsewhere] = [
      await person(),
      await person({ firstName: "Zoé", lastName: "Naissance", usageName: "Usage" }),
      await person({ firstName: "Yann" }),
      await person({ firstName: "Xavier" }),
    ];
    await register(reference.id, "2026-12-12", [here.id, gone.id]);
    // An imported line of the same day: cancelling the date takes it too.
    await db.trainingRecord.create({
      data: {
        personId: unattached.id,
        referenceId: reference.id,
        date: d("2026-12-12"),
        result: "REGISTERED",
      },
    });
    await register(reference.id, "2026-12-13", [elsewhere.id]);
    await db.person.updateMany({
      where: { id: { in: [gone.id, unattached.id, elsewhere.id] } },
      data: { archivedAt: new Date() },
    });
    const { upcoming } = await trainingDates(db, actor, today);
    const [row, other] = upcoming.filter((r) => r.referenceId === reference.id);
    expect(row?.people.map((p) => p.ref)).toEqual([here.ref]);
    expect(row?.archived.map((p) => [p.name, p.result]).sort()).toEqual([
      ["Yann Fictif", "REGISTERED"],
      ["Zoé Usage", "REGISTERED"],
    ]);
    expect(other?.archived.map((p) => p.name)).toEqual(["Xavier Fictif"]);
    const { people } = await cancelTrainingDate(db, actor, {
      sessionId: row?.sessionId ?? "",
      reason: "Essai (fictif)",
    });
    expect(people).toBe((row?.people.length ?? 0) + (row?.archived.length ?? 0));
  });

  it("one person has one name: on a date, on its page, in the search, in « À inscrire »", async () => {
    const reference = await makeReference(db);
    const p = await person({ firstName: "Zoé", lastName: "Naissance", usageName: "Usage" });
    const other = await makeReference(db);
    await db.trainingWish.create({ data: { personId: p.id, referenceId: other.id } });
    await register(reference.id, "2026-12-12", [p.id]);
    const { upcoming } = await trainingDates(db, actor, today);
    const row = upcoming.find((r) => r.referenceId === reference.id);
    const page = await sessionDetail(db, actor, row?.sessionId ?? "", today);
    const { people } = await entryCandidates(db, actor, today, 5000);
    const needs = await loadTrainingNeeds(db, actor, today, [p.id]);
    const found = people.find((x) => x.id === p.id);
    expect([
      row?.people[0]?.name,
      `${page?.lines[0]?.firstName ?? ""} ${page?.lines[0]?.lastName ?? ""}`,
      found && `${found.firstName} ${found.usageName ?? found.lastName}`,
      needs.find((g) => g.referenceId === other.id)?.people[0]?.name,
    ]).toEqual(Array(4).fill("Zoé Usage"));
    // Still found by the name she had.
    expect(found?.lastName).toBe("Naissance");
  });

  it("a line to confirm waits for its result for 12 months, a registration for ever", async () => {
    const reference = await makeReference(db);
    const p = await person({ status: "CANDIDATE", nivol: null });
    const add = (day: string, result: "REGISTERED" | "TO_CONFIRM", sessionId?: string) =>
      db.trainingRecord.create({
        data: { personId: p.id, referenceId: reference.id, date: d(day), result, sessionId },
      });
    await add("2019-03-02", "REGISTERED");
    await add("2025-11-06", "TO_CONFIRM"); // exactly 12 months: too old
    await add("2025-11-07", "TO_CONFIRM");
    await add("2026-11-06", "TO_CONFIRM"); // today: not over
    const { id } = await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2026-10-01"),
      endDate: d("2026-10-02"),
    });
    await add("2026-10-01", "TO_CONFIRM", id);
    const { toEnter } = await trainingDates(db, actor, today);
    expect(
      toEnter
        .filter((r) => r.referenceId === reference.id)
        .map((r) => [iso(r.startDate), r.sessionId, r.people.map((x) => x.ref)]),
    ).toEqual([
      ["2019-03-02", null, [p.ref]],
      ["2025-11-07", null, [p.ref]],
      ["2026-10-01", id, [p.ref]],
    ]);
  });

  it("a date of several days counts from its last day, as in « À inscrire »", async () => {
    const reference = await makeReference(db);
    const add = async (startDate: string, endDate: string) => {
      const p = await person();
      const date = await addTrainingDate(db, actor, {
        ...details,
        referenceId: reference.id,
        startDate: d(startDate),
        endDate: d(endDate),
      });
      // Expired, and an unclear result: in one list or the other.
      await db.trainingRecord.createMany({
        data: [
          {
            personId: p.id,
            referenceId: reference.id,
            result: "PASSED",
            date: d("2022-01-01"),
            expiresAt: d("2023-12-31"),
          },
          {
            personId: p.id,
            referenceId: reference.id,
            sessionId: date.id,
            result: "TO_CONFIRM",
            date: d(startDate),
          },
        ],
      });
      return p.ref;
    };
    const running = await add("2026-11-05", "2026-11-06");
    const longAgo = await add("2025-11-05", "2025-11-07");
    const { toEnter } = await trainingDates(db, actor, today);
    const needs = await loadTrainingNeeds(db, actor, today);
    const refs = (rows: { referenceId: string; people: { ref: string }[] }[]) =>
      rows.filter((r) => r.referenceId === reference.id).flatMap((r) => r.people.map((p) => p.ref));
    expect(refs(toEnter)).toEqual([longAgo]);
    expect(refs(needs)).toEqual([running]);
  });

  it("never cuts the results to enter", async () => {
    const reference = await makeReference(db);
    const p = await person();
    const days = Array.from(
      { length: 120 },
      (_, i) => new Date(d("2020-01-01").getTime() + i * 864e5),
    );
    const sessions = await db.trainingSession.createManyAndReturn({
      data: days.slice(0, 60).map((startDate) => ({ referenceId: reference.id, startDate })),
    });
    await db.trainingRecord.createMany({
      data: days.map((date) => ({
        personId: p.id,
        referenceId: reference.id,
        date,
        sessionId: sessions.find((s) => s.startDate.getTime() === date.getTime())?.id ?? null,
      })),
    });
    const { toEnter } = await trainingDates(db, actor, today);
    expect(toEnter.filter((r) => r.referenceId === reference.id)).toHaveLength(120);
  });

  it("imported lines", async () => {
    const reference = await makeReference(db);
    const [a, b] = [await person(), await person()];
    const data = {
      referenceId: reference.id,
      date: d("2026-10-10"),
      result: "REGISTERED" as const,
    };
    const first = await db.trainingRecord.create({ data: { ...data, personId: a.id } });
    await db.trainingRecord.create({ data: { ...data, personId: b.id } });
    const mine = async () =>
      (await trainingDates(db, actor, today)).toEnter.filter((r) => r.referenceId === reference.id);
    const [group, ...others] = await mine();
    expect(others).toEqual([]);
    expect([group?.sessionId, group?.people.length]).toEqual([null, 2]);
    const { id } = await addTrainingDate(db, actor, {
      ...details,
      referenceId: reference.id,
      startDate: d("2026-10-10"),
    });
    expect((await line(first.id)).sessionId).toBe(id);
    // Imported again after the date exists: still one date on the screen.
    const c = await person();
    const late = await db.trainingRecord.create({ data: { ...data, personId: c.id } });
    const rows = await mine();
    expect(rows.map((r) => [r.sessionId, r.people.length])).toEqual([[id, 3]]);
    // Cancelling the date leaves nobody behind.
    expect(
      await cancelTrainingDate(db, actor, { sessionId: id, reason: "Essai (fictif)" }),
    ).toEqual({ people: 3, pseToCheck: 0 });
    expect((await line(late.id)).cancelledAt).not.toBeNull();
  });

  it("the first result on an imported date attaches the whole date", async () => {
    const reference = await makeReference(db);
    const [a, b] = [await person(), await person()];
    const data = {
      referenceId: reference.id,
      date: d("2026-10-10"),
      result: "REGISTERED" as const,
    };
    const first = await db.trainingRecord.create({ data: { ...data, personId: a.id } });
    const second = await db.trainingRecord.create({ data: { ...data, personId: b.id } });
    await validateTraining(db, actor, { recordId: first.id, outcome: "ABSENT" }, today);
    const [x, y] = [await line(first.id), await line(second.id)];
    expect(x.sessionId).not.toBeNull();
    expect(y.sessionId).toBe(x.sessionId);
  });
});

describe("what the page of a date says", () => {
  it("shows the lines that join the date later, archived people included", async () => {
    const { reference, recordId } = await registered("2025-10-10", false);
    const sessionId = (await line(recordId)).sessionId ?? "";
    const archived = await person({ archivedAt: new Date() });
    const old = await person();
    await db.trainingRecord.createMany({
      data: [archived, old].map((p) => ({
        personId: p.id,
        referenceId: reference.id,
        date: d("2025-10-10"),
        result: "TO_CONFIRM" as const,
      })),
    });
    // Neither another day, nor a real result, nor a cancelled line.
    await db.trainingRecord.createMany({
      data: [
        { date: d("2025-10-11"), result: "TO_CONFIRM" as const },
        { date: d("2025-10-10"), result: "PASSED" as const },
        { date: d("2025-10-10"), result: "TO_CONFIRM" as const, cancelledAt: new Date() },
      ].map((r) => ({ ...r, personId: old.id, referenceId: reference.id })),
    });
    await expect(
      cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" }),
    ).rejects.toThrow(/à confirmer/);
    const detail = await sessionDetail(db, actor, sessionId, today);
    expect(detail?.lines.map((l) => [l.ref, l.result, l.archived]).sort()).toEqual(
      [
        [(await line(recordId)).personId, "REGISTERED", false],
        [archived.id, "TO_CONFIRM", true],
        [old.id, "TO_CONFIRM", false],
      ]
        .map(([id, ...rest]) => [
          [archived, old].find((p) => p.id === id)?.ref ??
            detail?.lines.find((l) => l.personId === id)?.ref,
          ...rest,
        ])
        .sort(),
    );
    expect(detail?.registered).toBe(3);
  });

  it("who comes back to « À inscrire » is what the list then shows", async () => {
    interface Extra {
      result: "PASSED" | "REGISTERED";
      date: Date | null;
      expiresAt?: Date;
    }
    const cases: Record<string, { day: string; extra?: Extra; wish?: boolean; end?: string }> = {
      plain: { day: "2026-10-10" },
      "more than a year ago": { day: "2025-10-10" },
      "a year ago, with a request": { day: "2025-10-10", wish: true },
      "still valid": {
        day: "2026-10-10",
        extra: { result: "PASSED", date: d("2026-01-10"), expiresAt: d("2027-12-31") },
      },
      "passed since": {
        day: "2026-10-10",
        extra: { result: "PASSED", date: d("2026-10-20"), expiresAt: d("2027-12-31") },
      },
      "a pass without a date": { day: "2026-10-10", extra: { result: "PASSED", date: null } },
      "expired, long ago": {
        day: "2025-10-10",
        extra: { result: "PASSED", date: d("2022-01-10"), expiresAt: d("2023-12-31") },
      },
      "registered elsewhere": {
        day: "2026-10-10",
        extra: { result: "REGISTERED", date: d("2027-01-09") },
      },
    };
    const said: Record<string, [boolean, boolean]> = {};
    for (const [name, c] of Object.entries(cases))
      for (const after of ["cancel", "miss"] as const) {
        const { reference, person: p, recordId } = await registered(c.day, c.wish ?? false);
        if (c.extra)
          await db.trainingRecord.create({
            data: {
              ...c.extra,
              personId: p.id,
              referenceId: reference.id,
              // Entered before `today`, which is not the clock of the computer.
              createdAt: d("2026-10-01"),
            },
          });
        const sessionId = (await line(recordId)).sessionId ?? "";
        const detail = await sessionDetail(db, actor, sessionId, today);
        const flags = detail?.lines.find((l) => l.id === recordId);
        const { toEnter } = await trainingDates(db, actor, today);
        const listed = toEnter
          .find((r) => r.sessionId === sessionId)
          ?.people.find((x) => x.recordId === recordId);
        expect(listed, name).toMatchObject({
          comesBack: flags?.comesBack,
          comesBackAfterMiss: flags?.comesBackAfterMiss,
        });
        if (after === "cancel")
          await cancelTrainingDate(db, actor, { sessionId, reason: "Essai (fictif)" });
        else await validateTraining(db, actor, { recordId, outcome: "FAILED" }, today);
        const shown = (await loadTrainingNeeds(db, actor, today)).some(
          (g) => g.referenceId === reference.id && g.people.some((x) => x.ref === p.ref),
        );
        expect(after === "cancel" ? flags?.comesBack : flags?.comesBackAfterMiss, name).toBe(shown);
        said[name] = [flags?.comesBack ?? false, flags?.comesBackAfterMiss ?? false];
      }
    // Both answers exist, and they are not always the same.
    expect(said).toMatchObject({
      plain: [true, true],
      "more than a year ago": [false, false],
      "registered elsewhere": [false, false],
      "a pass without a date": [true, false],
    });
  });

  it("an archived person and somebody inactive do not come back", async () => {
    for (const over of [{ archivedAt: new Date() }, { status: "INACTIVE" as const }]) {
      const { recordId, person: p } = await registered("2026-10-10");
      await db.person.update({ where: { id: p.id }, data: over });
      const sessionId = (await line(recordId)).sessionId ?? "";
      expect((await sessionDetail(db, actor, sessionId, today))?.lines).toMatchObject([
        { comesBack: false, comesBackAfterMiss: false },
      ]);
    }
  });

  it("the list of people says when it was cut", async () => {
    await Promise.all([person(), person(), person()]);
    const all = await entryCandidates(db, actor, today);
    expect(all.limitReached).toBe(false);
    const total = all.people.length;
    expect(await entryCandidates(db, actor, today, total)).toEqual(all);
    const cut = await entryCandidates(db, actor, today, total - 1);
    expect(cut).toEqual({ people: all.people.slice(0, -1), limitReached: true });
  });
});

describe("equal rights", () => {
  it("an active account without function does each write; a deactivated one is refused", async () => {
    expect(actor.profiles.size).toBe(0);
    const reference = await makeReference(db);
    const p = await person();
    const write = async (startDate: string) => {
      const [added, edited, moved, validated, cancelled] = [
        await addTrainingDateAction({ referenceId: reference.id, startDate }),
        await editTrainingDateAction({
          id: ids.session,
          startDate,
          place: "Salle (fictive)",
          seen: { startDate, endDate: null, place: null, pegassUrl: null },
        }),
        await moveRegistrationAction({ id: ids.record, day: "2026-01-20" }),
        await validateTrainingAction({ id: ids.record, outcome: "FAILED", seenDate: "2026-01-20" }),
        await cancelTrainingDateAction({ id: ids.session, reason: "Essai (fictif)" }),
      ];
      return [added, edited, moved, validated, cancelled].map((r) => (r.ok ? "ok" : r.code));
    };
    const [record = ""] = await register(reference.id, "2026-01-12", [p.id]);
    const ids = { record, session: (await line(record)).sessionId ?? "" };
    await db.user.update({ where: { id: signedIn.userId }, data: { active: false } });
    expect(new Set(await write("2026-01-12"))).toEqual(new Set(["UNAUTHENTICATED"]));
    expect((await line(record)).result).toBe("REGISTERED");
    await db.user.update({ where: { id: signedIn.userId }, data: { active: true } });
    expect(await write("2026-01-12")).toEqual(["ok", "ok", "ok", "ok", "ok"]);
  });

  it("checks what the browser sends", async () => {
    const r = await validateTrainingAction({
      id: "abc",
      outcome: "PASSED",
      date: "",
      seenDate: null,
    });
    expect(!r.ok && r.fieldErrors?.date).toEqual(["Date invalide (JJ/MM/AAAA)."]);
  });
});
