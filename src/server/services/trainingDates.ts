import { Prisma } from "@/generated/prisma/client";
import type { PersonStatus, TrainingResult } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { withAudit, type Actor as AuditActor, type AuditRecorder } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import { loadPersonFactsMany, newVolunteerMonths } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql, type VisibilityContext } from "../policy/visibility";
import { computeExpiresAt } from "../reference";
import type { NumericSettings } from "../settings";
import { awaitsConfirmation, type Returns } from "../trainingNeeds";
import { pseRefusal } from "../trainees";
import { PSE_CODES, pseGate, settleTrack } from "./trainees";
import { loadReturns, returnsOf } from "./trainingNeeds";
import { notifyUrgence } from "./urgence";

/**
 * Known training dates, the people registered on them, and their results
 * (docs/formations.md). A date is a `TrainingSession`, a registration a live
 * `REGISTERED` line. Once written by the app, a dated registration belongs to
 * the live session of that training and day.
 *
 * **Lock order**, the same for every write of this file and of `trainings.ts`:
 *   1. the advisory lock of the training (several: sorted by id);
 *   2. the session rows of that training; 3. the persons (by id, FOR SHARE);
 *   4. training lines, only of persons locked in 3; 5. their requests.
 * Everything is read again after step 1. The purge deletes a person, then her
 * lines and requests by cascade: whoever has the person first (step 3) goes
 * first, and we never hold a line she needs before that. A change of status
 * waits at step 3 too. « À faire » locks its tasks, then at most a person.
 * So neither these writes, nor the purge, nor « À faire » can wait for each
 * other in a circle. A PSE result then takes the lock of the track, always last
 * (`trainees.ts`).
 *
 * Exception, the import of the workbook: it does not take steps 1 and 2, and
 * holds many persons, then many lines, in the order of the file. It can meet
 * us in a circle: PostgreSQL then stops one of the two, whole, and it has to
 * be started again. It is rare, and nothing is written by half.
 */

const auditActor = (actor: Actor): AuditActor => ({ userId: actor.userId, label: actor.name });
const invalid = (message: string) => new DomainError("INVALID_DATA", message);

export const LINE_NOT_FOUND = "Ligne introuvable. Recharge la page.";
const MOVED = "La date de cette personne a changé. Recharge la page.";
const ALREADY_ENTERED = "Ce résultat est déjà saisi. Recharge la page.";
export const DATE_CANCELLED = "Cette date est annulée.";
export const DATE_CHANGED = "Cette date a changé. Recharge la page.";
const ALREADY_HERE = "Cette personne est déjà inscrite à cette date. Choisis un autre jour.";
export const DATE_REQUIRED = "Indique la date de la formation.";

/** Results still to be entered. */
const PENDING: TrainingResult[] = ["REGISTERED", "TO_CONFIRM"];

export const isPending = (result: TrainingResult) => PENDING.includes(result);

const sameDay = (a: Date | null | undefined, b: Date | null | undefined) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);
const lastDay = (s: { startDate: Date; endDate: Date | null }) => s.endDate ?? s.startDate;
/** The day falls within a date of one or several days. */
export const covers = (s: { startDate: Date; endDate: Date | null }, day: Date) =>
  s.startDate.getTime() <= day.getTime() && day.getTime() <= lastDay(s).getTime();

// ---------------------------------------------------------------------------
// Locks
// ---------------------------------------------------------------------------

/** Steps 1 and 2: one writer at a time per training (the rows, for a writer without step 1). */
export async function lockTrainings(tx: Tx, referenceIds: readonly string[]): Promise<void> {
  const ids = [...new Set(referenceIds)].sort();
  for (const id of ids)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`training:${id}`}))`;
  await tx.$queryRaw`
    SELECT id FROM training_sessions WHERE reference_id = ANY(${ids}::text[])
    ORDER BY id FOR UPDATE`;
}

/** Step 3: these people stay as they are (status, archive, purge) until the end. */
export async function lockPersons(tx: Tx, personIds: readonly string[]) {
  const ids = [...new Set(personIds)];
  if (ids.length === 0) return [];
  return tx.$queryRaw<{ id: string; archived: boolean }[]>`
    SELECT id, archived_at IS NOT NULL AS archived FROM persons
    WHERE id = ANY(${ids}::text[]) ORDER BY id FOR SHARE`;
}

/** An archived person is not put on a date; one who was purged no longer exists. */
export function assertCanRegister(
  persons: readonly { id: string; archived: boolean }[],
  personIds: readonly string[],
): void {
  if (persons.length < new Set(personIds).size)
    throw invalid("Personne introuvable. Recharge la page.");
  if (persons.some((p) => p.archived)) throw invalid("Une fiche est archivée. Recharge la page.");
}

// ---------------------------------------------------------------------------
// The PSE: who may be registered, and the end of a track
// ---------------------------------------------------------------------------

/** A person about to be registered for a training, by its code. */
export interface PsePlace {
  personId: string;
  code: string;
}

/**
 * Refuses the whole group when one of these people cannot be registered for
 * the PSE yet; any other training passes. Call it on **every** path that
 * registers somebody on a new date, after the locks. A line that already has a
 * result: after it is written and the tracks are settled, since a wrong pass
 * would hide what is missing. The refusal then undoes everything. It is not a
 * warning.
 */
export async function assertPseAllowed(
  tx: Tx,
  places: readonly PsePlace[],
  today: Date,
): Promise<void> {
  const ids = places.filter((p) => PSE_CODES.includes(p.code)).map((p) => p.personId);
  const blocks = await pseGate(tx, ids, today);
  if (blocks.length > 0) throw invalid(pseRefusal(blocks));
}

/**
 * A result to confirm on a day to come has no result yet: it is a registration
 * under another name. `days`: the day typed, and that of the date she is on.
 */
export const awaitsItsDay = (
  result: TrainingResult,
  days: readonly (Date | null | undefined)[],
  today: Date,
) => result === "TO_CONFIRM" && days.some((day) => day && day.getTime() > today.getTime());

const FUTURE_PASS = "La date d'obtention ne peut pas être dans le futur.";

/** A pass on a day to come would end a track without a PSE. Other trainings: a warning. */
export function assertPassPossible(
  code: string,
  result: TrainingResult,
  date: Date | null,
  today: Date,
): void {
  if (result === "PASSED" && PSE_CODES.includes(code) && date && date.getTime() > today.getTime())
    throw invalid(FUTURE_PASS);
}

/** After PSE results: the track of each person ends, or opens again. Last of the transaction. */
export async function settlePseTracks(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  lines: readonly PsePlace[],
  today: Date,
): Promise<void> {
  const ids = lines.filter((l) => PSE_CODES.includes(l.code)).map((l) => l.personId);
  for (const personId of [...new Set(ids)].sort())
    await settleTrack(tx, audit, actor, personId, today, "PSE_RESULT");
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

function assertPeriod(startDate: Date, endDate: Date | null | undefined): void {
  if (endDate && endDate.getTime() < startDate.getTime())
    throw invalid("La date de fin est avant la date de début.");
}

/** The live date of this training that starts on this day (the oldest, should there be two). */
export async function liveSessionId(
  tx: Tx,
  referenceId: string,
  day: Date,
): Promise<string | null> {
  const row = await tx.trainingSession.findFirst({
    where: { referenceId, startDate: day, cancelledAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return row?.id ?? null;
}

/**
 * Imported lines of this day without a session join it. Somebody who already
 * has a line on this date keeps that one: the imported duplicate is cancelled,
 * with its reason. The lines of `keep` are about to be written: never those.
 */
export async function attachOrphans(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  session: { id: string; referenceId: string; startDate: Date },
  keep: readonly string[] = [],
): Promise<void> {
  const where = {
    referenceId: session.referenceId,
    date: session.startDate,
    sessionId: null,
    cancelledAt: null,
    result: { in: PENDING },
  };
  const found = await tx.trainingRecord.findMany({ where, select: { personId: true } });
  if (found.length === 0) return;
  await lockPersons(
    tx,
    found.map((r) => r.personId),
  );
  const orphans = await tx.trainingRecord.findMany({
    where,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, personId: true },
  });
  const present = new Set((await liveLines(tx, session.id)).map((r) => r.personId));
  const joining: string[] = [];
  const duplicates: string[] = [];
  const kept = (r: { id: string }) => (keep.includes(r.id) ? 0 : 1);
  for (const r of orphans.sort((a, b) => kept(a) - kept(b))) {
    if (present.has(r.personId) && !keep.includes(r.id)) duplicates.push(r.id);
    else joining.push(r.id);
    present.add(r.personId);
  }
  await tx.trainingRecord.updateMany({
    where: { id: { in: joining } },
    data: { sessionId: session.id, updatedById: actor.userId },
  });
  for (const id of joining)
    audit.updated("TrainingRecord", id, { sessionId: null }, { sessionId: session.id });
  if (duplicates.length === 0) return;
  const cancelReason = "Inscription en double sur cette date";
  await tx.trainingRecord.updateMany({
    where: { id: { in: duplicates } },
    data: {
      cancelledAt: new Date(),
      cancelledById: actor.userId,
      cancelReason,
      updatedById: actor.userId,
    },
  });
  for (const id of duplicates) audit.cancelled("TrainingRecord", id, cancelReason);
}

/**
 * The live date of a training on a day, created when nobody noted it yet (an
 * existing one keeps its own details). Returns the session id.
 */
export async function ensureTrainingDate(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  input: {
    referenceId: string;
    day: Date;
    endDate?: Date | null;
    place?: string | null;
    pegassUrl?: string | null;
  },
  keep: readonly string[] = [],
): Promise<string> {
  await lockTrainings(tx, [input.referenceId]);
  let id = await liveSessionId(tx, input.referenceId, input.day);
  if (!id) {
    assertPeriod(input.day, input.endDate);
    const reference = await tx.referenceItem.findUnique({
      where: { id: input.referenceId },
      select: { kind: true },
    });
    if (reference?.kind !== "TRAINING") throw invalid("Choisis une formation (pas une fonction).");
    const row = await tx.trainingSession.create({
      data: {
        referenceId: input.referenceId,
        startDate: input.day,
        endDate: input.endDate ?? null,
        place: input.place ?? null,
        pegassUrl: input.pegassUrl ?? null,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("TrainingSession", row.id, row);
    id = row.id;
  }
  const session = { id, referenceId: input.referenceId, startDate: input.day };
  await attachOrphans(tx, audit, actor, session, keep);
  return id;
}

/** « Ajouter une date »: an existing day is opened again, never doubled. */
export async function addTrainingDate(
  db: Db,
  actor: Actor,
  input: {
    referenceId: string;
    startDate: Date;
    endDate: Date | null;
    place: string | null;
    pegassUrl: string | null;
  },
): Promise<{ id: string; existed: boolean }> {
  authorize(actor, "trainingSession.manage");
  assertPeriod(input.startDate, input.endDate);
  const { startDate: day, ...details } = input;
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockTrainings(tx, [input.referenceId]);
    const existed = (await liveSessionId(tx, input.referenceId, day)) !== null;
    return { id: await ensureTrainingDate(tx, audit, actor, { ...details, day }), existed };
  });
}

/** Locks a date and returns it as it is now. */
async function openSession(tx: Tx, sessionId: string) {
  const seen = await tx.trainingSession.findUnique({
    where: { id: sessionId },
    select: { referenceId: true },
  });
  if (!seen) throw invalid("Date introuvable. Recharge la page.");
  await lockTrainings(tx, [seen.referenceId]);
  const session = await tx.trainingSession.findUnique({ where: { id: sessionId } });
  if (!session) throw invalid("Date introuvable. Recharge la page.");
  return session;
}

const liveLines = (tx: Tx, sessionId: string) =>
  tx.trainingRecord.findMany({ where: { sessionId, cancelledAt: null }, orderBy: { id: "asc" } });

/**
 * A date with a result is neither cancelled nor moved to another day; one
 * with a line to confirm waits for it.
 */
function assertNoResult(
  lines: readonly { result: TrainingResult }[],
  refusal: { entered: string; toConfirm: string },
): void {
  if (lines.some((r) => !PENDING.includes(r.result)))
    throw invalid(`Un résultat est déjà saisi pour cette date. ${refusal.entered}`);
  if (lines.some((r) => r.result === "TO_CONFIRM"))
    throw invalid(`Un résultat est à confirmer pour cette date. ${refusal.toConfirm}`);
}

/** The details of a date as the page displayed them, never read again. */
interface SeenDate {
  startDate: Date;
  endDate: Date | null;
  place: string | null;
  pegassUrl: string | null;
}

/**
 * « Modifier la date »: the registered people follow the day. Refused when
 * somebody else changed the date since the page was loaded.
 */
export async function editTrainingDate(
  db: Db,
  actor: Actor,
  input: {
    sessionId: string;
    startDate: Date;
    endDate: Date | null;
    place: string | null;
    pegassUrl: string | null;
    seen: SeenDate;
  },
): Promise<void> {
  authorize(actor, "trainingSession.manage");
  assertPeriod(input.startDate, input.endDate);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const before = await openSession(tx, input.sessionId);
    if (before.cancelledAt) throw invalid(DATE_CANCELLED);
    const { sessionId, seen, ...details } = input;
    const unchanged =
      sameDay(before.startDate, seen.startDate) &&
      sameDay(before.endDate, seen.endDate) &&
      before.place === seen.place &&
      before.pegassUrl === seen.pegassUrl;
    if (!unchanged) throw invalid(DATE_CHANGED);
    await attachOrphans(tx, audit, actor, before);
    await lockPersons(
      tx,
      (await liveLines(tx, before.id)).map((r) => r.personId),
    );
    const lines = await liveLines(tx, before.id);
    if (!sameDay(before.startDate, input.startDate)) {
      assertNoResult(lines, {
        entered: "Tu ne peux plus changer le jour.",
        toConfirm: "Saisis-le avant de changer le jour.",
      });
      if (await liveSessionId(tx, before.referenceId, input.startDate))
        throw invalid("Cette formation a déjà une date ce jour-là.");
    }
    const after = await tx.trainingSession.update({
      where: { id: sessionId },
      data: { ...details, updatedById: actor.userId },
    });
    audit.updated("TrainingSession", sessionId, before, after);
    for (const row of lines.filter((r) => r.result === "REGISTERED")) {
      const moved = await tx.trainingRecord.update({
        where: { id: row.id },
        data: {
          date: after.startDate,
          // A place or a link noted for this person only is kept.
          place: row.place === before.place ? after.place : row.place,
          pegassUrl: row.pegassUrl === before.pegassUrl ? after.pegassUrl : row.pegassUrl,
          updatedById: actor.userId,
        },
      });
      audit.updated("TrainingRecord", row.id, row, moved);
    }
    await attachOrphans(tx, audit, actor, after);
  });
}

/** Trainees among them who are registered for the PSE and miss this module. */
async function countPseToCheck(
  tx: Tx,
  personIds: readonly string[],
  referenceId: string,
  today: Date,
): Promise<number> {
  const missing = (await pseGate(tx, personIds, today)).filter((b) =>
    b.missing.some((m) => m.kind === "MODULE" && m.referenceId === referenceId),
  );
  if (missing.length === 0) return 0;
  const registered = await tx.trainingRecord.findMany({
    where: {
      personId: { in: missing.map((b) => b.personId) },
      reference: { code: { in: [...PSE_CODES] } },
      result: "REGISTERED",
      cancelledAt: null,
      OR: [{ session: { cancelledAt: null } }, { sessionId: null, date: { not: null } }],
    },
    distinct: ["personId"],
    select: { personId: true },
  });
  return registered.length;
}

/**
 * « Annuler cette date »: the date and its registrations are cancelled at
 * the same instant (`loadTrainingNeeds` recognises it), the requests reopen.
 * A date cancelled by the old version, with registrations still live, passes
 * again: only its lines and requests change.
 *
 * `pseToCheck`: among these people, the trainees registered for the PSE who no
 * longer have a date for this module. Their registration stays.
 */
export async function cancelTrainingDate(
  db: Db,
  actor: Actor,
  input: { sessionId: string; reason: string },
  today: Date = toParisDay(),
): Promise<{ people: number; pseToCheck: number }> {
  authorize(actor, "trainingSession.manage");
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    const session = await openSession(tx, input.sessionId);
    if (!session.cancelledAt) await attachOrphans(tx, audit, actor, session);
    const scheduled = { sessionId: session.id, status: "SCHEDULED" as const };
    const wishes = await tx.trainingWish.findMany({
      where: scheduled,
      select: { personId: true },
    });
    const seen = await liveLines(tx, session.id);
    await lockPersons(
      tx,
      [...seen, ...wishes].map((r) => r.personId),
    );
    const live = await liveLines(tx, session.id);
    const lines = live.filter((r) => r.result === "REGISTERED");
    if (session.cancelledAt) {
      if (lines.length === 0 && wishes.length === 0) throw invalid("Cette date est déjà annulée.");
    } else {
      assertNoResult(live, {
        entered: "Tu ne peux plus l'annuler.",
        toConfirm: "Saisis-le avant de l'annuler.",
      });
    }
    const cancelledAt = session.cancelledAt ?? new Date();
    const cancelled = {
      cancelledAt,
      cancelledById: actor.userId,
      cancelReason: session.cancelReason ?? input.reason,
      updatedById: actor.userId,
    };
    if (!session.cancelledAt) {
      await tx.trainingSession.update({ where: { id: session.id }, data: cancelled });
      audit.cancelled("TrainingSession", session.id, input.reason);
    }
    await tx.trainingRecord.updateMany({
      where: { id: { in: lines.map((r) => r.id) } },
      data: cancelled,
    });
    for (const r of lines) audit.cancelled("TrainingRecord", r.id, input.reason);
    const people = new Set(lines.map((r) => r.personId));
    for (const personId of new Set([...people, ...wishes.map((w) => w.personId)]))
      await settleWish(tx, audit, actor, personId, session.referenceId);
    const pseToCheck = await countPseToCheck(tx, [...people], session.referenceId, today);
    return { people: people.size, pseToCheck };
  });
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/**
 * The request of a person after her registrations changed: `SCHEDULED` on the
 * date she is registered on (`preferred` first), back to `OPEN` when no date
 * is left. Never creates a request.
 */
export async function settleWish(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  personId: string,
  referenceId: string,
  preferred?: string,
): Promise<void> {
  const wish = await tx.trainingWish.findFirst({
    where: { personId, referenceId, status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] } },
  });
  if (!wish) return;
  const lines = await tx.trainingRecord.findMany({
    where: {
      personId,
      referenceId,
      result: "REGISTERED",
      cancelledAt: null,
      session: { cancelledAt: null },
    },
    orderBy: { date: "desc" },
    select: { sessionId: true },
  });
  const dates = lines.map((l) => l.sessionId);
  const sessionId =
    [preferred, wish.sessionId].find((id) => id && dates.includes(id)) ?? dates[0] ?? null;
  // Nothing to reopen: a request waiting in a list keeps its state.
  if (!sessionId && wish.status !== "SCHEDULED") return;
  const after = await tx.trainingWish.update({
    where: { id: wish.id },
    data: { status: sessionId ? "SCHEDULED" : "OPEN", sessionId, updatedById: actor.userId },
  });
  audit.updated("TrainingWish", wish.id, wish, after);
}

/** The training is passed: the request is done. */
export async function closeWish(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  personId: string,
  referenceId: string,
): Promise<void> {
  const open = await tx.trainingWish.findMany({
    where: { personId, referenceId, status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] } },
  });
  for (const w of open) {
    const after = await tx.trainingWish.update({
      where: { id: w.id },
      data: { status: "DONE", updatedById: actor.userId },
    });
    audit.updated("TrainingWish", w.id, w, after);
  }
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const lineInclude = { reference: true, session: true } as const;
export type TrainingLineRow = Prisma.TrainingRecordGetPayload<{ include: typeof lineInclude }>;

/**
 * The live lines as they are now, after steps 1 to 3. `referenceIds` were
 * read before the lock: a line whose training changed since is left out.
 */
export async function lockLines(
  tx: Tx,
  seen: readonly { id: string; personId: string; referenceId: string }[],
): Promise<TrainingLineRow[]> {
  const referenceIds = [...new Set(seen.map((r) => r.referenceId))];
  await lockTrainings(tx, referenceIds);
  await lockPersons(
    tx,
    seen.map((r) => r.personId),
  );
  return tx.trainingRecord.findMany({
    where: { id: { in: seen.map((r) => r.id) }, referenceId: { in: referenceIds } },
    include: lineInclude,
    orderBy: { id: "asc" },
  });
}

/** Before a result: the imported registrations of these days get their session. */
export async function attachLines(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  rows: readonly TrainingLineRow[],
): Promise<void> {
  const days = new Map<string, { referenceId: string; day: Date }>();
  for (const r of rows)
    if (r.result === "REGISTERED" && r.date && !r.sessionId && !r.cancelledAt)
      days.set(`${r.referenceId}|${String(r.date.getTime())}`, {
        referenceId: r.referenceId,
        day: r.date,
      });
  const keep = rows.map((r) => r.id);
  for (const input of days.values()) await ensureTrainingDate(tx, audit, actor, input, keep);
}

/**
 * The line is no longer on the day the page displayed. Two days are true: the
 * first one of its date, and its own (imported lines may have the second day).
 * Shown without a day (null): the line has none of its own, whatever its date.
 */
export function hasMoved(row: TrainingLineRow, seenDate: Date | null): boolean {
  if (!seenDate) return row.date !== null;
  return ![row.session?.startDate, row.date].some((day) => sameDay(day, seenDate));
}

/**
 * A failure or an absence needs a date, given or known: a day is never
 * invented. And nobody fails a training before its first day.
 */
export function assertMissPossible(
  days: { first: Date | null | undefined; date: Date | null },
  today: Date,
): void {
  if (!days.date) throw invalid(DATE_REQUIRED);
  if ([days.first, days.date].some((day) => day && day.getTime() > today.getTime()))
    throw invalid("Cette formation n'a pas encore eu lieu. Change d'abord la date.");
}

/**
 * Writes a result on a line (never `REGISTERED`: see `placeOnDate`) and
 * settles the request.
 */
export async function writeResult(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  id: string,
  input: { result: Exclude<TrainingResult, "REGISTERED">; date: Date | null },
  today: Date,
): Promise<Date | null> {
  const row = await tx.trainingRecord.findUniqueOrThrow({ where: { id }, include: lineInclude });
  const { reference, session, ...before } = row;
  const missed = input.result === "FAILED" || input.result === "ABSENT";
  const date = input.date ?? row.date ?? session?.startDate ?? null;
  if (missed) assertMissPossible({ first: session?.startDate ?? row.date, date }, today);
  assertPassPossible(reference.code, input.result, date, today);
  const after = await tx.trainingRecord.update({
    where: { id },
    data: {
      result: input.result,
      date,
      expiresAt: input.result === "PASSED" ? computeExpiresAt(reference, date) : null,
      updatedById: actor.userId,
    },
  });
  audit.updated("TrainingRecord", id, before, after);
  if (input.result === "PASSED") await closeWish(tx, audit, actor, row.personId, row.referenceId);
  else if (missed) await settleWish(tx, audit, actor, row.personId, row.referenceId);
  return date;
}

/** Where a line goes for this day: the date it is on already, or another one. */
async function placement(tx: Tx, row: TrainingLineRow, day: Date) {
  const own = row.session && !row.session.cancelledAt ? row.session : null;
  const starting = sameDay(own?.startDate, day)
    ? (own?.id ?? null)
    : await liveSessionId(tx, row.referenceId, day);
  const stays = own !== null && (starting === own.id || (starting === null && covers(own, day)));
  return stays ? { stays, own, starting } : { stays, own: null, starting };
}

/**
 * Among these lines about to be « Inscrit », the new registrations, for
 * `assertPseAllowed`. Read before `placeOnDate`: somebody already registered on
 * this very day keeps her registration, so is not asked.
 */
export async function newPlaces(
  tx: Tx,
  lines: readonly { row: TrainingLineRow; day: Date | null }[],
): Promise<PsePlace[]> {
  const places: PsePlace[] = [];
  for (const { row, day } of lines) {
    const { code } = row.reference;
    if (!PSE_CODES.includes(code)) continue;
    const kept =
      row.result === "REGISTERED" &&
      (day === null ||
        (!row.session && sameDay(row.date, day)) ||
        (await placement(tx, row, day)).stays);
    if (!kept) places.push({ personId: row.personId, code });
  }
  return places;
}

/**
 * Puts an existing line on a day, as a registration; its request follows. The
 * live date that starts on this day comes first. Another day of the date she
 * is already on moves nobody: refused. With `mustMove`, so is her own day,
 * which is otherwise a line saved without a change. The PSE rule is checked
 * by the caller (`newPlaces`, `assertPseAllowed`).
 */
export async function placeOnDate(
  tx: Tx,
  audit: AuditRecorder,
  actor: Actor,
  row: TrainingLineRow,
  day: Date,
  { mustMove = false }: { mustMove?: boolean } = {},
): Promise<void> {
  const { reference: _reference, session: current, ...before } = row;
  const registered = row.result === "REGISTERED";
  const { stays, own, starting } = await placement(tx, row, day);
  if (stays) {
    const unchanged = starting === own.id || sameDay(row.date, day);
    if ((mustMove && registered) || (PENDING.includes(row.result) && !unchanged))
      throw invalid(ALREADY_HERE);
    if (registered && sameDay(row.date, own.startDate)) return;
  } else if (mustMove && registered && !current && sameDay(row.date, day)) {
    throw invalid(ALREADY_HERE);
  }
  assertCanRegister(await lockPersons(tx, [row.personId]), [row.personId]);
  const target = stays ? own.id : starting;
  const twin = await tx.trainingRecord.count({
    where: {
      id: { not: row.id },
      personId: row.personId,
      referenceId: row.referenceId,
      result: "REGISTERED",
      cancelledAt: null,
      OR: [
        ...(target ? [{ sessionId: target }] : []),
        { sessionId: null, date: stays ? own.startDate : day },
      ],
    },
  });
  if (twin > 0) throw invalid("Cette personne est déjà inscrite à cette date.");
  const sessionId = stays
    ? own.id
    : await ensureTrainingDate(tx, audit, actor, { referenceId: row.referenceId, day }, [row.id]);
  const session = await tx.trainingSession.findUniqueOrThrow({ where: { id: sessionId } });
  const after = await tx.trainingRecord.update({
    where: { id: row.id },
    data: {
      result: "REGISTERED",
      sessionId,
      date: session.startDate,
      // The place and the link were those of the previous date.
      ...(row.sessionId === sessionId
        ? {}
        : { place: session.place, pegassUrl: session.pegassUrl }),
      expiresAt: null,
      updatedById: actor.userId,
    },
  });
  audit.updated("TrainingRecord", row.id, before, after);
  await settleWish(tx, audit, actor, row.personId, row.referenceId, sessionId);
}

/** The line and the right to change it, before the transaction. */
export async function writableLine(db: Db, actor: Actor, recordId: string, today: Date) {
  const line = await db.trainingRecord.findUnique({
    where: { id: recordId },
    select: { id: true, personId: true, referenceId: true },
  });
  const person = line && (await loadPersonFactsMany(db, [line.personId], today)).get(line.personId);
  if (!line || !person) throw invalid(LINE_NOT_FOUND);
  authorize(actor, "training.write", { person });
  return line;
}

/** The line, locked, still waiting for its result. */
async function pendingLine(tx: Tx, seen: Awaited<ReturnType<typeof writableLine>>) {
  const [row] = await lockLines(tx, [seen]);
  if (!row) throw invalid(LINE_NOT_FOUND);
  if (row.cancelledAt) throw invalid("Cette ligne est annulée. Recharge la page.");
  if (!PENDING.includes(row.result)) throw invalid(ALREADY_ENTERED);
  return row;
}

/** « Changer la date »: same line, other day; its request follows. No e-mail to Urgence. */
export async function moveRegistration(
  db: Db,
  actor: Actor,
  input: {
    recordId: string;
    day: Date;
    /** Given: refused when the line is no longer on the day the page displayed. */
    seenDate?: Date | null | undefined;
  },
  today: Date = toParisDay(),
): Promise<void> {
  const seen = await writableLine(db, actor, input.recordId, today);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const row = await pendingLine(tx, seen);
    if (input.seenDate !== undefined && hasMoved(row, input.seenDate)) throw invalid(MOVED);
    // Still without a result: nothing to write before the rule.
    await assertPseAllowed(tx, await newPlaces(tx, [{ row, day: input.day }]), today);
    await placeOnDate(tx, audit, actor, row, input.day, { mustMove: true });
  });
}

/**
 * « Valider »: the result of one planned training, entered once. A failure or
 * an absence takes the date given, else that of the line; without any, refused.
 * `seenDate` is the day the page displayed.
 */
export async function validateTraining(
  db: Db,
  actor: Actor,
  input: { recordId: string; seenDate: Date | null } & (
    { outcome: "PASSED"; date: Date } | { outcome: "FAILED" | "ABSENT"; date?: Date | null }
  ),
  today: Date = toParisDay(),
): Promise<void> {
  if (input.date && input.date.getTime() > today.getTime())
    throw invalid(
      input.outcome === "PASSED"
        ? FUTURE_PASS
        : "La date de la formation ne peut pas être dans le futur.",
    );
  const seen = await writableLine(db, actor, input.recordId, today);
  const done = await withAudit(db, auditActor(actor), async (tx, audit) => {
    const row = await pendingLine(tx, seen);
    if (hasMoved(row, input.seenDate)) throw invalid(MOVED);
    await attachLines(tx, audit, actor, [row]);
    // The old version, during a deploy, does not take our lock: claim the line first.
    const { count } = await tx.trainingRecord.updateMany({
      where: { id: row.id, cancelledAt: null, result: { in: PENDING } },
      data: { updatedById: actor.userId },
    });
    if (count === 0) throw invalid(ALREADY_ENTERED);
    const date = await writeResult(
      tx,
      audit,
      actor,
      row.id,
      { result: input.outcome, date: input.date ?? null },
      today,
    );
    const line = { personId: row.personId, code: row.reference.code };
    await settlePseTracks(tx, audit, actor, [line], today);
    return { reference: row.reference, date };
  });
  // After the transaction: the result is kept whatever happens to the e-mail.
  await notifyUrgence(db, actor, { ...done, result: input.outcome, recordIds: [input.recordId] });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export interface TrainingDateRow {
  /** Null: imported lines of the same training and day, not opened yet. */
  sessionId: string | null;
  referenceId: string;
  code: string;
  label: string;
  startDate: Date;
  endDate: Date | null;
  place: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  people: ({
    recordId: string;
    ref: string;
    name: string;
    email: string | null;
    result: TrainingResult;
  } & Returns)[];
  /** Archived people the date still holds: not listed, but cancelled with it. */
  archived: { name: string; result: TrainingResult }[];
}

const PAST_LIMIT = 50;

const dateInclude = { reference: { select: { code: true, label: true } } } as const;

interface Line {
  recordId: string;
  personId: string;
  sessionId: string | null;
  referenceId: string;
  code: string;
  label: string;
  /** Of the training, and of the person: read here for `returnsOf`. */
  active: boolean;
  status: PersonStatus;
  date: Date | null;
  place: string | null;
  result: TrainingResult;
  ref: string;
  firstName: string;
  /** The usage name when she has one, as everywhere on screen. */
  lastName: string;
  email: string | null;
}

interface DatesQuery {
  /** Dates to read; `orphanDays` are those of the lines without a date of their own. */
  sessions: (
    orphanDays: { referenceId: string; startDate: Date }[],
  ) => Promise<Prisma.TrainingSessionGetPayload<{ include: typeof dateInclude }>[]>;
  /** Lines without a date of their own, on `training_records t`. */
  orphans: Prisma.Sql;
  missesResult: (line: Line, session: TrainingDateRow | null) => boolean;
}

/** A result is missing: a registration whatever its age, or a line that `awaitsConfirmation`. */
const missesResultOn =
  (day: Date): DatesQuery["missesResult"] =>
  (line, session) =>
    line.result === "REGISTERED" ||
    awaitsConfirmation({ ...line, cancelledAt: null, session }, day);

/**
 * Dates and the people on them, archived ones left out. Imported lines of the
 * same training and day make one date, or join the one that is opened.
 */
async function datesWithPeople(db: DbOrTx, visible: Prisma.Sql, query: DatesQuery) {
  const lines = (where: Prisma.Sql) => db.$queryRaw<Line[]>`
    SELECT t.id AS "recordId", t.person_id AS "personId", t.session_id AS "sessionId", t.reference_id AS "referenceId",
      r.code, r.label, r.active, p.status::text AS status, t.date, t.place, t.result::text AS result,
      p.ref, p.first_name AS "firstName", COALESCE(p.usage_name, p.last_name) AS "lastName", p.email
    FROM training_records t JOIN persons p ON p.id = t.person_id
    JOIN reference_items r ON r.id = t.reference_id
    WHERE t.cancelled_at IS NULL AND p.archived_at IS NULL AND ${visible} AND ${where}
    ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)), binivol_normalize(p.first_name), t.id`;
  const orphans = (
    await lines(Prisma.sql`t.session_id IS NULL AND t.date IS NOT NULL
      AND t.result IN ('REGISTERED'::"TrainingResult", 'TO_CONFIRM'::"TrainingResult")
      AND ${query.orphans}`)
  ).flatMap((line) =>
    line.date && query.missesResult(line, null) ? [{ ...line, date: line.date }] : [],
  );
  const sessions = await query.sessions([
    ...new Map(
      orphans.map((o) => [
        `${o.referenceId}|${String(o.date.getTime())}`,
        { referenceId: o.referenceId, startDate: o.date },
      ]),
    ).values(),
  ]);
  const linked =
    sessions.length === 0
      ? []
      : await lines(Prisma.sql`t.session_id = ANY(${sessions.map((s) => s.id)}::text[])`);

  const rows = new Map<string, TrainingDateRow>();
  const byDay = new Map<string, TrainingDateRow>();
  const dayKey = (referenceId: string, date: Date) => `${referenceId}|${String(date.getTime())}`;
  for (const s of sessions.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const row: TrainingDateRow = {
      sessionId: s.id,
      referenceId: s.referenceId,
      ...s.reference,
      startDate: s.startDate,
      endDate: s.endDate,
      place: s.place,
      cancelledAt: s.cancelledAt,
      cancelReason: s.cancelReason,
      people: [],
      archived: [],
    };
    rows.set(s.id, row);
    const key = dayKey(s.referenceId, s.startDate);
    if (!s.cancelledAt && !byDay.has(key)) byDay.set(key, row);
  }
  /** Lines whose result is missing, by date. */
  const waiting = new Map<TrainingDateRow, Line[]>();
  const personIds = new Map<string, string>();
  const addPerson = (row: TrainingDateRow, line: Line) => {
    row.people.push({
      recordId: line.recordId,
      ref: line.ref,
      name: `${line.firstName} ${line.lastName}`,
      email: line.email,
      result: line.result,
      comesBack: false,
      comesBackAfterMiss: false,
    });
    personIds.set(line.recordId, line.personId);
    if (query.missesResult(line, line.sessionId ? row : null))
      waiting.set(row, [...(waiting.get(row) ?? []), line]);
  };
  for (const line of linked) {
    const row = line.sessionId ? rows.get(line.sessionId) : undefined;
    if (row) addPerson(row, line);
  }
  for (const line of orphans) {
    const key = dayKey(line.referenceId, line.date);
    let row = byDay.get(key);
    if (!row) {
      row = {
        sessionId: null,
        referenceId: line.referenceId,
        code: line.code,
        label: line.label,
        startDate: line.date,
        endDate: null,
        place: line.place,
        cancelledAt: null,
        cancelReason: null,
        people: [],
        archived: [],
      };
      rows.set(key, row);
      byDay.set(key, row);
    }
    addPerson(row, line);
  }
  return { rows: [...rows.values()], waiting, personIds };
}

/** Her name on screen: the usage name when she has one. */
const NAME = Prisma.sql`p.first_name || ' ' || COALESCE(p.usage_name, p.last_name)`;

/** The archived people of these dates, with the imported lines that `attachOrphans` would add. */
async function addArchived(db: DbOrTx, visible: Prisma.Sql, rows: readonly TrainingDateRow[]) {
  const opened = new Map(rows.flatMap((row) => (row.sessionId ? [[row.sessionId, row]] : [])));
  if (opened.size === 0) return;
  const found = await db.$queryRaw<{ sessionId: string; name: string; result: TrainingResult }[]>`
    SELECT s.id AS "sessionId", ${NAME} AS name, t.result::text AS result
    FROM training_sessions s
    JOIN training_records t ON t.session_id = s.id
      OR (t.session_id IS NULL AND s.cancelled_at IS NULL
        AND t.reference_id = s.reference_id AND t.date = s.start_date
        AND t.result IN ('REGISTERED'::"TrainingResult", 'TO_CONFIRM'::"TrainingResult"))
    JOIN persons p ON p.id = t.person_id
    WHERE s.id = ANY(${[...opened.keys()]}::text[])
      AND t.cancelled_at IS NULL AND p.archived_at IS NOT NULL AND ${visible}
    ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)), binivol_normalize(p.first_name), t.id`;
  for (const { sessionId, name, result } of found)
    opened.get(sessionId)?.archived.push({ name, result });
}

const byDate = (a: TrainingDateRow, b: TrainingDateRow) =>
  a.startDate.getTime() - b.startDate.getTime() || a.code.localeCompare(b.code);

/** Not over on `day`. */
const notOverOn = (day: Date): Prisma.TrainingSessionWhereInput[] => [
  { endDate: { gte: day } },
  { endDate: null, startDate: { gte: day } },
];
/** With a line whose result may be missing. */
const withPending: Prisma.TrainingSessionWhereInput = {
  records: { some: { cancelledAt: null, result: { in: PENDING } } },
};

/**
 * The known dates. `toEnter`: the last day is before today and a result is
 * missing, that is a registration whatever its age, or a line that
 * `awaitsConfirmation` (the rule « À inscrire » follows too); never cut.
 * `upcoming`: today or later, not cancelled. `past`: the others, the latest
 * 50. Archived people are apart (`archived`).
 */
export async function trainingDates(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<{ toEnter: TrainingDateRow[]; upcoming: TrainingDateRow[]; past: TrainingDateRow[] }> {
  authorize(actor, "trainingSession.manage");
  const visible = visibleSql(actor, "training.read", {
    day,
    newVolunteerMonths: await newVolunteerMonths(db),
  });
  const over: Prisma.TrainingSessionWhereInput = {
    OR: [{ endDate: { lt: day } }, { endDate: null, startDate: { lt: day } }],
  };
  const { rows, waiting, personIds } = await datesWithPeople(db, visible, {
    orphans: Prisma.sql`TRUE`,
    missesResult: missesResultOn(day),
    sessions: async (orphanDays) => {
      const [open, others] = await Promise.all([
        db.trainingSession.findMany({
          where: { cancelledAt: null, OR: [...notOverOn(day), withPending, ...orphanDays] },
          include: dateInclude,
        }),
        db.trainingSession.findMany({
          where: { OR: [{ cancelledAt: { not: null } }, { ...over, NOT: withPending }] },
          orderBy: [{ startDate: "desc" }, { id: "asc" }],
          take: PAST_LIMIT,
          include: dateInclude,
        }),
      ]);
      return [...new Map([...open, ...others].map((s) => [s.id, s])).values()];
    },
  });

  const toEnter: TrainingDateRow[] = [];
  const upcoming: TrainingDateRow[] = [];
  const past: TrainingDateRow[] = [];
  for (const row of rows) {
    if (row.cancelledAt) past.push(row);
    else if (lastDay(row).getTime() >= day.getTime()) upcoming.push(row);
    else if (waiting.has(row)) toEnter.push(row);
    else past.push(row);
  }
  const shown = {
    toEnter: toEnter.sort(byDate),
    upcoming: upcoming.sort(byDate),
    past: past.sort((a, b) => byDate(b, a)).slice(0, PAST_LIMIT),
  };
  const all = Object.values(shown).flat();
  await addArchived(db, visible, all);
  const people = all.flatMap((row) => row.people.map((person) => ({ row, person })));
  const returns = await loadReturns(
    db,
    people.map(({ row, person }) => ({
      id: person.recordId,
      personId: personIds.get(person.recordId) ?? "",
      referenceId: row.referenceId,
      date: row,
    })),
    day,
  );
  for (const { person } of people) Object.assign(person, returns.get(person.recordId));
  return shown;
}

export interface PendingDate {
  sessionId: string | null;
  referenceId: string;
  code: string;
  startDate: Date;
  endDate: Date | null;
  /** Those whose result is missing, never empty. */
  people: {
    recordId: string;
    personId: string;
    ref: string;
    name: string;
    /** Read for a date with one person only: her result is entered on the spot. */
    comesBackAfterMiss: boolean;
  }[];
}

/**
 * The dates of `toEnter`, plus those that end on `day`, with the people whose
 * result is missing only (« Aujourd'hui »).
 */
export async function pendingResults(
  db: DbOrTx,
  actor: Actor,
  ctx: VisibilityContext & Pick<NumericSettings, "alertDays">,
): Promise<PendingDate[]> {
  authorize(actor, "trainingSession.manage");
  const { day } = ctx;
  const missing = missesResultOn(day);
  const { rows, waiting } = await datesWithPeople(db, visibleSql(actor, "training.read", ctx), {
    orphans: Prisma.sql`t.date <= ${day}::date`,
    // On the last day, a result to confirm is already missing.
    missesResult: (line, session) =>
      missing(line, session) ||
      (line.result === "TO_CONFIRM" &&
        (session ? lastDay(session) : line.date)?.getTime() === day.getTime()),
    sessions: (orphanDays) =>
      db.trainingSession.findMany({
        where: { cancelledAt: null, startDate: { lte: day }, OR: [withPending, ...orphanDays] },
        include: dateInclude,
      }),
  });
  const dates = rows
    .filter((row) => lastDay(row).getTime() <= day.getTime())
    .sort(byDate)
    .flatMap((row) => {
      const lines = waiting.get(row);
      return lines ? [{ row, lines }] : [];
    });
  const alone = dates.flatMap(({ row, lines: [line, other] }) =>
    line && !other ? [{ row, line }] : [],
  );
  const returns = await returnsOf(
    db,
    alone.map(({ row, line }) => ({
      id: line.recordId,
      personId: line.personId,
      referenceId: line.referenceId,
      date: row,
    })),
    {
      alertDays: ctx.alertDays,
      persons: alone.map(({ line }) => ({ id: line.personId, status: line.status })),
      references: [
        ...new Map(
          alone.map(({ line: { referenceId: id, code, active } }) => [id, { id, code, active }]),
        ).values(),
      ],
    },
    day,
  );
  return dates.map(({ row, lines }) => ({
    sessionId: row.sessionId,
    referenceId: row.referenceId,
    code: row.code,
    startDate: row.startDate,
    endDate: row.endDate,
    people: lines.map((line) => ({
      recordId: line.recordId,
      personId: line.personId,
      ref: line.ref,
      name: `${line.firstName} ${line.lastName}`,
      comesBackAfterMiss: returns.get(line.recordId)?.comesBackAfterMiss ?? false,
    })),
  }));
}

/**
 * Dates that are not over, starting by `until`, with the number of people
 * registered. One that ends on `day` with people on it has results to enter
 * instead (`pendingResults`), or has them all.
 */
export async function comingDates(
  db: DbOrTx,
  actor: Actor,
  ctx: VisibilityContext,
  until: Date,
): Promise<(Omit<PendingDate, "people"> & { registered: number })[]> {
  authorize(actor, "trainingSession.manage");
  const { day } = ctx;
  const { rows } = await datesWithPeople(db, visibleSql(actor, "training.read", ctx), {
    orphans: Prisma.sql`t.date > ${day}::date AND t.date <= ${until}::date
      AND t.result = 'REGISTERED'::"TrainingResult"`,
    missesResult: (line) => line.result === "REGISTERED",
    sessions: () =>
      db.trainingSession.findMany({
        where: { cancelledAt: null, startDate: { lte: until }, OR: notOverOn(day) },
        include: dateInclude,
      }),
  });
  return rows
    .filter((row) => lastDay(row).getTime() > day.getTime() || row.people.length === 0)
    .sort(byDate)
    .map((row) => ({
      sessionId: row.sessionId,
      referenceId: row.referenceId,
      code: row.code,
      startDate: row.startDate,
      endDate: row.endDate,
      registered: row.people.filter((p) => p.result === "REGISTERED").length,
    }));
}
