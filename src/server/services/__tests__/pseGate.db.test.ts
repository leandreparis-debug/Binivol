import { beforeEach, describe, expect, it } from "vitest";
import { seedBase } from "../../../../prisma/seed/index";
import type { TrainingResult } from "@/generated/prisma/enums";
import { loadActor } from "@/server/auth/loadActor";
import { loadPersonFacts } from "@/server/policy/facts";
import { createDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { openDeclaredQualification } from "@/server/services/declaredDiplomas";
import { cancelMission, removeFromMission } from "@/server/services/missions";
import { pseGate, traineePage } from "@/server/services/trainees";
import {
  addTrainingDate,
  cancelTrainingDate,
  editTrainingDate,
  moveRegistration,
  validateTraining,
} from "@/server/services/trainingDates";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import {
  addTrainingWish,
  cancelTrainingRecord,
  recordTrainingGroup,
  setTrainingResults,
  updateReferenceItem,
  type GroupEntryInput,
} from "@/server/services/trainings";
import { pseRefusal } from "@/server/trainees";
import {
  makeMission,
  makePerson,
  makeTrack,
  makeUser,
  seenLine,
  testNivol,
} from "@/test/db/factories";
import { saveGear } from "@/test/db/gear";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { toParisDay } from "@/lib/dates";

/** The PSE rule on every path that registers somebody, and what its results do to the track. */
const db = getTestDb();
const today = toParisDay();
const plus = (days: number) => new Date(today.getTime() + days * 86_400_000);
const ref = (code: string) => `seed_ref_${code.toLowerCase()}`;
const PSE = ref("PSE");
const SOON = plus(20);
const details = { endDate: null, place: null, pegassUrl: null };
let actor: Actor;

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  const loaded = await loadActor(db, (await makeUser(db)).id);
  if (!loaded) throw new Error("no actor");
  actor = loaded;
});

const volunteer = (data: Parameters<typeof makePerson>[1] = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), ...data });
const record = (personId: string, code: string, data: object = {}) =>
  db.trainingRecord.create({
    data: { personId, referenceId: ref(code), result: "PASSED", date: plus(-30), ...data },
  });

/** Modules passed; the gear and the post are missing. */
async function trainee(firstName = "Louise") {
  const { id } = await volunteer({ firstName, lastName: "Exemple" });
  for (const code of ["CRB", "GQS", "TCAU", "TCAS"]) await record(id, code);
  await makeTrack(db, { personId: id });
  return id;
}
/** Every step done. */
async function ready(firstName = "Rose") {
  const id = await trainee(firstName);
  await saveGear(db, actor, { personId: id, step: "DONE", on: today });
  const mission = await makeMission(db, { date: plus(-3) });
  const line = await db.missionAttendance.create({
    data: { missionId: mission.id, personId: id, state: "PRESENT", role: "TRAINEE" },
  });
  return { id, missionId: mission.id, attendanceId: line.id };
}

const NOT_READY =
  "Louise Exemple ne peut pas encore s'inscrire au PSE. Il manque : matériel, poste de secours.";
/** Who is refused on every path, and the sentence shown (null: the one of `pseRefusal`). */
const REFUSED: [string, () => Promise<string>, string | null][] = [
  ["a trainee not ready", trainee, NOT_READY],
  [
    "a candidate",
    async () => (await makePerson(db, { firstName: "Noé", lastName: "Exemple" })).id,
    "Noé Exemple n'a pas encore son NIVOL. L'inscription au PSE vient après.",
  ],
  [
    "a former volunteer who applies again",
    async () => {
      const { id } = await volunteer({ status: "LEFT", leftAt: plus(-90) });
      await db.candidacy.create({ data: { personId: id, stage: "FIRST_CONTACT" } });
      return id;
    },
    null,
  ],
];
const sentence = async (personId: string, text: string | null) =>
  text ?? pseRefusal(await pseGate(db, [personId], today));

type Entry = Partial<GroupEntryInput> & { personIds: string[] };
const enter = (input: Entry) =>
  recordTrainingGroup(
    db,
    actor,
    { referenceId: PSE, date: null, result: "REGISTERED", ...input },
    today,
  );
/** Accepts the warnings, as « Enregistrer quand même ». */
async function enterAnyway(input: Entry) {
  let r = await enter(input);
  if (!r.saved) r = await enter({ ...input, acceptedWarnings: r.warningsKey });
  if (!r.saved) throw new Error("not saved");
  return r.recordIds[0] ?? "";
}
const newDate = async (day = SOON, code = "PSE") =>
  (await addTrainingDate(db, actor, { referenceId: ref(code), startDate: day, ...details })).id;
/** Already registered: by the workbook, or before her track opened. */
const already = async (personId: string, day = SOON) =>
  (
    await record(personId, "PSE", {
      sessionId: await newDate(day),
      date: day,
      result: "REGISTERED",
    })
  ).id;
const pseLines = () => db.trainingRecord.findMany({ where: { referenceId: PSE } });
const lineOf = (id: string) => db.trainingRecord.findUniqueOrThrow({ where: { id } });
const setResult = (
  ids: string[],
  seenResult: TrainingResult,
  seenDate: Date | null,
  result: TrainingResult,
  date: Date | null = null,
) =>
  setTrainingResults(
    db,
    actor,
    { lines: ids.map((id) => ({ id, seenResult, seenDate })), result, date },
    today,
  );
const trackOf = (personId: string) => db.traineeTrack.findFirstOrThrow({ where: { personId } });
const steps = async (personId: string) => {
  const facts = await loadPersonFacts(db, personId, today);
  if (!facts) throw new Error("no facts");
  const page = await traineePage(db, actor, personId, facts, today);
  if (!page) throw new Error("not in a track");
  return page.steps;
};

describe.each(REFUSED)("refused on every path: %s", (_who, make, text) => {
  it("page of a date, « Inscrire », and nothing is written", async () => {
    const id = await make();
    const sessionId = await newDate();
    const audits = await db.auditLog.count();
    await expect(enter({ personIds: [id], sessionId, seenDate: SOON })).rejects.toThrow(
      await sentence(id, text),
    );
    expect(await pseLines()).toEqual([]);
    expect(await db.auditLog.count()).toBe(audits);
  });

  it("new date with people: the date stays, nobody is on it", async () => {
    const id = await make();
    await newDate();
    await expect(enter({ personIds: [id], date: SOON })).rejects.toThrow(await sentence(id, text));
    expect(await db.trainingSession.count({ where: { referenceId: PSE } })).toBe(1);
    expect(await pseLines()).toEqual([]);
  });

  it("« À inscrire »: no date is created, the request stays open", async () => {
    const id = await make();
    await db.trainingWish.create({ data: { personId: id, referenceId: PSE } });
    await expect(enter({ personIds: [id], date: SOON })).rejects.toThrow(await sentence(id, text));
    expect(await db.trainingSession.count({ where: { referenceId: PSE } })).toBe(0);
    expect(await db.trainingWish.findFirstOrThrow()).toMatchObject({ status: "OPEN" });
  });

  it("person page, « Ajouter une formation » without a day", async () => {
    const id = await make();
    await expect(enter({ personIds: [id] })).rejects.toThrow(await sentence(id, text));
    expect(await pseLines()).toEqual([]);
  });

  it("« Changer la date »: the old date stays", async () => {
    const id = await make();
    const recordId = await already(id);
    await expect(moveRegistration(db, actor, { recordId, day: plus(40) }, today)).rejects.toThrow(
      await sentence(id, text),
    );
    expect((await lineOf(recordId)).date).toEqual(SOON);
    expect(await db.trainingSession.count({ where: { referenceId: PSE } })).toBe(1);
  });

  it.each(["FAILED", "TO_CONFIRM", "PASSED"] as const)(
    "matrix or results, %s back to « Inscrit », with or without a day",
    async (result) => {
      const id = await make();
      // Before: a wrong pass hides what is missing.
      const refusal = await sentence(id, text);
      const line = await record(id, "PSE", { result, date: plus(-10) });
      for (const date of [null, SOON])
        await expect(setResult([line.id], result, plus(-10), "REGISTERED", date)).rejects.toThrow(
          refusal,
        );
      expect((await lineOf(line.id)).result).toBe(result);
    },
  );

  it("the results form with « Inscrit » and another day is a new registration", async () => {
    const id = await make();
    const recordId = await already(id);
    await expect(setResult([recordId], "REGISTERED", SOON, "REGISTERED", plus(40))).rejects.toThrow(
      await sentence(id, text),
    );
    expect((await lineOf(recordId)).date).toEqual(SOON);
  });

  it("« À confirmer » on a day to come is a registration too", async () => {
    const id = await make();
    await expect(enter({ personIds: [id], date: SOON, result: "TO_CONFIRM" })).rejects.toThrow(
      await sentence(id, text),
    );
    const refusal = await sentence(id, text);
    for (const result of ["FAILED", "PASSED"] as const) {
      const line = await record(id, "PSE", { result, date: plus(-10) });
      await expect(setResult([line.id], result, plus(-10), "TO_CONFIRM", SOON)).rejects.toThrow(
        refusal,
      );
      await db.trainingRecord.delete({ where: { id: line.id } });
    }
  });

  it("« À confirmer » on a date to come, with a past day typed", async () => {
    const id = await make();
    const refusal = await sentence(id, text);
    const sessionId = await newDate();
    await expect(
      enter({ personIds: [id], sessionId, date: plus(-2), result: "TO_CONFIRM" }),
    ).rejects.toThrow(refusal);
    const line = await record(id, "PSE", { result: "ABSENT", sessionId, date: plus(-2) });
    for (const date of [null, plus(-1)])
      await expect(setResult([line.id], "ABSENT", plus(-2), "TO_CONFIRM", date)).rejects.toThrow(
        refusal,
      );
    expect((await lineOf(line.id)).result).toBe("ABSENT");
  });

  it("accepted: the same « Inscrit » saved again, and the whole date moved", async () => {
    const id = await make();
    const recordId = await already(id);
    await setResult([recordId], "REGISTERED", SOON, "REGISTERED");
    await setResult([recordId], "REGISTERED", SOON, "REGISTERED", SOON);
    const { sessionId } = await lineOf(recordId);
    await editTrainingDate(db, actor, {
      sessionId: sessionId ?? "",
      startDate: plus(40),
      ...details,
      seen: { startDate: SOON, ...details },
    });
    expect(await lineOf(recordId)).toMatchObject({ result: "REGISTERED", date: plus(40) });
  });

  it("accepted: an imported line joins its date", async () => {
    const id = await make();
    const imported = await record(id, "PSE", { result: "REGISTERED", date: SOON });
    const sessionId = await newDate();
    expect(await lineOf(imported.id)).toMatchObject({ sessionId, result: "REGISTERED" });
  });

  it("accepted: a request, a declared diploma, a result", async () => {
    const id = await make();
    await addTrainingWish(
      db,
      actor,
      { personId: id, referenceId: PSE, priority: 0, comment: null },
      today,
    );
    const diploma = await db.personDeclaredDiploma.create({
      data: { personId: id, label: "PSE2", code: "PSE2", year: 2020 },
    });
    await openDeclaredQualification(db, actor, { diplomaId: diploma.id });
    for (const result of ["FAILED", "ABSENT", "PASSED"] as const)
      await enterAnyway({ personIds: [id], result, date: plus(-5) });
    expect(await pseLines()).toHaveLength(4);
  });
});

describe("the gate", () => {
  it("a whole group is refused and names who", async () => {
    const people = [(await ready()).id, await trainee(), (await volunteer()).id];
    const candidate = await makePerson(db, { firstName: "Noé", lastName: "Exemple" });
    const attempt = enter({ personIds: [...people, candidate.id], date: SOON });
    await expect(attempt).rejects.toThrow(NOT_READY);
    await expect(attempt).rejects.toThrow("Noé Exemple n'a pas encore son NIVOL.");
    await expect(attempt).rejects.not.toThrow("Rose");
    expect(await pseLines()).toEqual([]);
  });

  it("a whole batch of results put back to « Inscrit » names everybody", async () => {
    const ids: string[] = [];
    for (const name of ["Louise", "Jeanne"])
      ids.push((await record(await trainee(name), "PSE", { result: "ABSENT" })).id);
    const attempt = setResult(ids, "ABSENT", plus(-30), "REGISTERED", SOON);
    await expect(attempt).rejects.toThrow("Louise Exemple");
    await expect(attempt).rejects.toThrow("Jeanne Exemple");
  });

  it("somebody already on the date does not block the others", async () => {
    const onIt = await trainee();
    await already(onIt);
    const other = await ready();
    await enterAnyway({ personIds: [onIt, other.id], date: SOON });
    expect((await pseLines()).map((l) => l.personId).sort()).toEqual([onIt, other.id].sort());
  });

  it("accepting the warnings does not pass the gate", async () => {
    const id = await trainee();
    await record(id, "PSE", { result: "FAILED", date: SOON });
    // The key of the warning she would have without the gate.
    await expect(
      enter({ personIds: [id], date: SOON, acceptedWarnings: `DUPLICATE_SESSION:${id}` }),
    ).rejects.toThrow(NOT_READY);
  });

  it("another volunteer keeps her warnings", async () => {
    const { id } = await volunteer({ status: "SUSPENDED" });
    const r = await enter({ personIds: [id], date: SOON });
    expect(!r.saved && r.warnings.map((w) => w.code)).toEqual(["NOT_PRESENT"]);
    await enterAnyway({ personIds: [id], date: SOON });
    expect(await pseLines()).toHaveLength(1);
  });

  it("another training asks for nothing", async () => {
    const id = await trainee();
    expect((await enter({ personIds: [id], referenceId: ref("PSC"), date: SOON })).saved).toBe(
      true,
    );
  });

  it("a ready trainee registers, without a warning, and moves", async () => {
    const { id } = await ready();
    const r = await enter({ personIds: [id], date: SOON });
    if (!r.saved) throw new Error("not saved");
    await moveRegistration(db, actor, { recordId: r.recordIds[0] ?? "", day: plus(40) }, today);
    expect(await pseLines()).toMatchObject([{ personId: id, date: plus(40) }]);
  });

  it("a module after the PSE date warns, and only then", async () => {
    const { id } = await ready();
    await db.trainingRecord.updateMany({
      where: { personId: id, referenceId: ref("TCAS") },
      data: { result: "REGISTERED", date: plus(30) },
    });
    const r = await enter({ personIds: [id], date: SOON });
    expect(!r.saved && r.warnings).toEqual([
      {
        code: "MODULE_AFTER_PSE",
        personId: id,
        message: "Rose Exemple : TCAS est prévu après le PSE.",
      },
    ]);
    expect((await enter({ personIds: [id], date: plus(35) })).saved).toBe(true);
  });
});

describe("a wrong pass", () => {
  it.each([
    ["REGISTERED", null],
    ["REGISTERED", SOON],
    ["TO_CONFIRM", SOON],
  ] as const)("put back to %s (%s): nothing changes, the track included", async (result, date) => {
    const id = await trainee();
    const line = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
    const before = [await trackOf(id), await lineOf(line), await db.auditLog.count()];
    expect(before[0]).toMatchObject({ endReason: "PSE_OBTAINED" });
    await expect(setResult([line], "PASSED", plus(-5), result, date)).rejects.toThrow(NOT_READY);
    expect([await trackOf(id), await lineOf(line), await db.auditLog.count()]).toEqual(before);
  });

  it.each([
    ["REGISTERED", null],
    ["REGISTERED", SOON],
    ["TO_CONFIRM", SOON],
  ] as const)("with an old expired PSE, put back to %s (%s): the same", async (result, date) => {
    const id = await trainee();
    await record(id, "PSE", { date: plus(-1500), expiresAt: plus(-400) });
    const line = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
    const before = [await trackOf(id), await lineOf(line), await db.auditLog.count()];
    expect(before[0]).toMatchObject({ endReason: "PSE_OBTAINED" });
    await expect(setResult([line], "PASSED", plus(-5), result, date)).rejects.toThrow(NOT_READY);
    expect([await trackOf(id), await lineOf(line), await db.auditLog.count()]).toEqual(before);
  });

  it.each([
    ["REGISTERED", null],
    ["REGISTERED", SOON],
    ["TO_CONFIRM", SOON],
  ] as const)(
    "with an old expired PSE and an undated one, put back to %s (%s): the same",
    async (result, date) => {
      const id = await trainee();
      await record(id, "PSE", { date: plus(-1500), expiresAt: plus(-400) });
      await record(id, "PSE", { date: null });
      const line = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
      const before = [await trackOf(id), await lineOf(line), await db.auditLog.count()];
      expect(before[0]).toMatchObject({ endReason: "PSE_OBTAINED" });
      await expect(setResult([line], "PASSED", plus(-5), result, date)).rejects.toThrow(NOT_READY);
      expect([await trackOf(id), await lineOf(line), await db.auditLog.count()]).toEqual(before);
    },
  );

  it("a ready trainee goes back to « Inscrit », and her track opens again", async () => {
    const { id } = await ready();
    const line = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
    await setResult([line], "PASSED", plus(-5), "REGISTERED", SOON);
    expect(await trackOf(id)).toMatchObject({ endedOn: null });
    expect(await lineOf(line)).toMatchObject({ result: "REGISTERED", date: SOON });
  });
});

describe("a pass on a day to come", () => {
  const FUTURE = "La date d'obtention ne peut pas être dans le futur.";

  it("is refused for the PSE, in a group and on a line", async () => {
    const id = await trainee();
    await expect(enter({ personIds: [id], result: "PASSED", date: SOON })).rejects.toThrow(FUTURE);
    const line = await already(id);
    const { sessionId } = await lineOf(line);
    await expect(enter({ personIds: [id], result: "PASSED", sessionId })).rejects.toThrow(FUTURE);
    for (const date of [null, SOON])
      await expect(setResult([line], "REGISTERED", SOON, "PASSED", date)).rejects.toThrow(FUTURE);
    expect(await pseLines()).toMatchObject([{ id: line, result: "REGISTERED" }]);
    expect(await trackOf(id)).toMatchObject({ endedOn: null });
  });

  it("stays a warning for another training", async () => {
    const id = await trainee();
    const r = await enter({
      personIds: [id],
      referenceId: ref("PSC"),
      result: "PASSED",
      date: SOON,
    });
    expect(!r.saved && r.warnings.map((w) => w.code)).toEqual(["FUTURE_DATE"]);
  });
});

describe("a PSE result and the track", () => {
  it.each<[string, (personId: string) => Promise<unknown>]>([
    [
      "« Valider »",
      async (id) =>
        validateTraining(
          db,
          actor,
          {
            recordId: await already(id, plus(-5)),
            seenDate: plus(-5),
            outcome: "PASSED",
            date: plus(-5),
          },
          today,
        ),
    ],
    ["a group entry", (id) => enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) })],
    [
      "the matrix or the results",
      async (id) => setResult([await already(id, plus(-5))], "REGISTERED", plus(-5), "PASSED"),
    ],
  ])("passed closes from %s", async (_path, pass) => {
    const { id } = await ready();
    await pass(id);
    expect(await trackOf(id)).toMatchObject({ endedOn: today, endReason: "PSE_OBTAINED" });
  });

  it("failed or absent keeps it open", async () => {
    const { id } = await ready();
    await setResult([await already(id, plus(-5))], "REGISTERED", plus(-5), "FAILED");
    expect(await trackOf(id)).toMatchObject({ endedOn: null });
  });

  it("corrected pass reopens, the gear is kept", async () => {
    const { id } = await ready();
    const line = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
    await setResult([line], "PASSED", plus(-5), "ABSENT");
    expect(await trackOf(id)).toMatchObject({ endedOn: null, endReason: null, gearDoneOn: today });
    expect(await db.traineeTrack.count()).toBe(1);
  });

  it("cancelled pass reopens", async () => {
    const { id } = await ready();
    const recordId = await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-5) });
    await cancelTrainingRecord(
      db,
      actor,
      { recordId, reason: "Erreur de saisie", ...(await seenLine(db, recordId)) },
      today,
    );
    expect(await trackOf(id)).toMatchObject({ endedOn: null, endReason: null });
  });

  it("a shorter validity expires the pass and does not reopen, a longer one closes", async () => {
    const validity = async (validityMonths: number | null) => {
      const item = await db.referenceItem.findUniqueOrThrow({ where: { id: PSE } });
      await updateReferenceItem(
        db,
        actor,
        { ...item, validityMonths, expiresEndOfYear: false, prerequisiteIds: [] },
        today,
      );
    };
    const { id } = await ready();
    const other = await trainee();
    await validity(12);
    await enterAnyway({ personIds: [id], result: "PASSED", date: plus(-100) });
    await record(other, "PSE", { date: plus(-100), expiresAt: plus(-1) });
    await validity(1);
    expect(await trackOf(id)).toMatchObject({ endReason: "PSE_OBTAINED" });
    expect(await trackOf(other)).toMatchObject({ endedOn: null });
    await validity(24);
    expect(await trackOf(other)).toMatchObject({ endReason: "PSE_OBTAINED" });
  });

  it("a validity change looks at the open tracks only", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      for (const id of [await trainee(), (await volunteer()).id, (await volunteer()).id])
        await record(id, "PSE", { date: plus(-100) });
      const item = await db.referenceItem.findUniqueOrThrow({ where: { id: PSE } });
      await updateReferenceItem(
        counted,
        actor,
        { ...item, validityMonths: 12, expiresEndOfYear: false, prerequisiteIds: [] },
        today,
      );
      const tracksRead = queries.filter((q) =>
        /^SELECT.*"gear_done_on".*"trainee_tracks"/s.test(q),
      );
      expect(tracksRead).toHaveLength(1);
    } finally {
      await counted.$disconnect();
    }
  });
});

describe("undone after the PSE registration", () => {
  it("module date cancelled later keeps the PSE registration and reports it", async () => {
    const { id } = await ready();
    const other = await trainee();
    await db.trainingRecord.deleteMany({ where: { referenceId: ref("TCAS") } });
    const sessionId = await newDate(plus(10), "TCAS");
    await enterAnyway({ personIds: [id, other], referenceId: ref("TCAS"), date: plus(10) });
    const pse = await enterAnyway({ personIds: [id], date: SOON });
    expect(
      await cancelTrainingDate(db, actor, { sessionId, reason: "Formateur absent" }, today),
    ).toEqual({ people: 2, pseToCheck: 1 });
    expect(await lineOf(pse)).toMatchObject({ result: "REGISTERED", cancelledAt: null });
    expect(await steps(id)).toMatchObject({
      pse: { state: "REGISTERED" },
      missing: [{ kind: "MODULE", code: "TCAS" }],
    });
    // The module is to register again.
    const needs = await loadTrainingNeeds(db, actor, today);
    expect(
      needs
        .find((g) => g.code === "TCAS")
        ?.people.map((p) => p.personId)
        .sort(),
    ).toEqual([id, other].sort());
  });

  it("a cancelled PSE date, or another training, has nothing to check", async () => {
    const { id } = await ready();
    await enterAnyway({ personIds: [id], date: SOON });
    const psc = await newDate(plus(10), "PSC");
    await enterAnyway({ personIds: [id], referenceId: ref("PSC"), date: plus(10) });
    expect(
      await cancelTrainingDate(db, actor, { sessionId: psc, reason: "Salle fermée" }, today),
    ).toEqual({ people: 1, pseToCheck: 0 });
    const { sessionId } = await db.trainingRecord.findFirstOrThrow({
      where: { referenceId: PSE },
    });
    expect(
      await cancelTrainingDate(
        db,
        actor,
        { sessionId: sessionId ?? "", reason: "Salle fermée" },
        today,
      ),
    ).toEqual({ people: 1, pseToCheck: 0 });
  });

  it.each<[string, (r: Awaited<ReturnType<typeof ready>>) => Promise<unknown>, string]>([
    [
      "a cancelled mission",
      ({ missionId }) => cancelMission(db, actor, { missionId, reason: "Pluie" }),
      "POST",
    ],
    [
      "a removed presence",
      ({ missionId, attendanceId }) => removeFromMission(db, actor, { missionId, attendanceId }),
      "POST",
    ],
    [
      "a corrected gear date",
      ({ id }) => saveGear(db, actor, { personId: id, step: "CLEARED" }),
      "GEAR",
    ],
  ])("%s keeps the PSE registration, the step is missing again", async (_what, undo, kind) => {
    const r = await ready();
    const pse = await enterAnyway({ personIds: [r.id], date: SOON });
    await undo(r);
    expect(await lineOf(pse)).toMatchObject({ result: "REGISTERED", cancelledAt: null });
    expect(await steps(r.id)).toMatchObject({ pse: { state: "REGISTERED" }, missing: [{ kind }] });
  });
});
