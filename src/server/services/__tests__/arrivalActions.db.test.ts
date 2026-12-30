import { beforeEach, expect, it, vi } from "vitest";
import { planCandidacyReminderAction } from "@/app/(app)/(aujourdhui)/arrivalActions";
import type { CandidacyReminderInput } from "@/lib/candidacyForms";
import { toParisDay } from "@/lib/dates";
import { addDaysIso, isoDay } from "@/lib/todos";
import { UNAUTHENTICATED_MESSAGE } from "@/server/actions/defineAction";
import { loadActor } from "@/server/auth/loadActor";
import type * as DbModule from "@/server/db";
import { makePerson, makeUser } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

// The action runs for real, only the session cookie and the page cache are replaced.
const signedIn = vi.hoisted(() => ({ userId: "" }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/auth/actor", () => ({
  getActor: () => loadActor(getTestDb(), signedIn.userId),
}));

const db = getTestDb();
const plus = (days: number) => addDaysIso(isoDay(toParisDay()), days);
let input: CandidacyReminderInput;
const saved = () => db.candidacy.findUniqueOrThrow({ where: { id: input.candidacyId } });

beforeEach(async () => {
  await resetDatabase(db);
  revalidatePath.mockClear();
  signedIn.userId = (await makeUser(db, { name: "Alix Fictive" })).id;
  const person = await makePerson(db, { status: "CANDIDATE" });
  const { id: candidacyId } = await db.candidacy.create({
    data: { personId: person.id, stage: "MEETING", nextAction: "Rappeler" },
  });
  input = {
    candidacyId,
    followUpAt: plus(1),
    nextAction: "  Proposer jeudi  ",
    seenFollowUpAt: "",
    seenNextAction: "Rappeler",
    seenStage: "MEETING",
  };
});

it("saves the next step and its day, for any active account, and refreshes the list", async () => {
  expect(await planCandidacyReminderAction(input)).toEqual({ ok: true, data: null });
  expect(await saved()).toMatchObject({
    nextAction: "Proposer jeudi",
    followUpAt: new Date(`${plus(1)}T00:00:00.000Z`),
    stage: "MEETING",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  // Sent twice, or from a screen that is no longer up to date: nothing more.
  expect(await planCandidacyReminderAction({ ...input, followUpAt: plus(9) })).toMatchObject({
    ok: false,
    code: "STALE_CANDIDACY",
  });
  expect((await saved()).followUpAt).toEqual(new Date(`${plus(1)}T00:00:00.000Z`));
});

it("refuses today, a date that is missing, an unknown candidacy", async () => {
  expect(await planCandidacyReminderAction({ ...input, followUpAt: plus(0) })).toMatchObject({
    ok: false,
    error: "Choisis une date à partir de demain.",
  });
  const missing = await planCandidacyReminderAction({ ...input, followUpAt: "" });
  expect(missing.ok ? null : missing.fieldErrors).toHaveProperty("followUpAt");
  expect(await planCandidacyReminderAction({ ...input, candidacyId: "inconnue" })).toMatchObject({
    ok: false,
    error: "Personne introuvable.",
  });
  expect((await saved()).followUpAt).toBeNull();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("without an active account, nothing is written", async () => {
  await db.user.update({ where: { id: signedIn.userId }, data: { active: false } });
  expect(await planCandidacyReminderAction(input)).toMatchObject({
    ok: false,
    error: UNAUTHENTICATED_MESSAGE,
  });
  expect((await saved()).followUpAt).toBeNull();
});
