import { Prisma } from "@/generated/prisma/client";
import type { PersonStatus, TraineeEndReason } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { withAudit, type AuditRecorder } from "../audit";
import { automationSettings } from "../automationSettings";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize, canSome } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
import { heldSql, SKILL_HELD_BY } from "../skillSql";
import {
  awaitsPresence,
  coreCodesFor,
  gearStep,
  traineeSteps,
  type PseBlock,
  type StepRecord,
  type TraineePost,
  type TraineeSteps,
} from "../trainees";

/**
 * Trainees, from the NIVOL to the PSE. A track (`trainee_tracks`) keeps its
 * start, its gear dates, its end and the reason; everything else is computed
 * (`../trainees.ts`).
 *
 * **Lock order**: whatever the transaction already locks (trainings, dates,
 * people, lines, requests; or follow-ups, candidacy, person), then the
 * advisory lock `track:<personId>`, always last, ids sorted. The state is read
 * again after it.
 */

const auditActor = (actor: Actor) => ({ userId: actor.userId, label: actor.name });
const invalid = (message: string) => new DomainError("INVALID_DATA", message);
const NOT_IN_TRACK = "Son parcours n'est plus ouvert. Recharge la page.";

/** Trainings that count as the PSE. */
export const PSE_CODES: readonly string[] = SKILL_HELD_BY.PSE ?? ["PSE"];

// ---------------------------------------------------------------------------
// Who is in a track
// ---------------------------------------------------------------------------

/**
 * In a track on `day`, on `persons p`: an open track, neither gone, nor a
 * candidate, nor archived, and no valid PSE. The last conditions are read
 * again here: a track left open by an older version misleads nobody.
 */
export function inTrackSql(day: Date): Prisma.Sql {
  return Prisma.sql`(
    p.archived_at IS NULL
    AND p.status NOT IN ('LEFT'::"PersonStatus", 'CANDIDATE'::"PersonStatus")
    AND EXISTS (SELECT 1 FROM trainee_tracks tt WHERE tt.person_id = p.id AND tt.ended_on IS NULL)
    AND NOT ${heldSql("PSE", day)})`;
}

/** What the caller has read already, not to read it again. */
export interface TraineeContext {
  coreTrainingCodes: readonly string[];
  /** People in a track, at least among those asked about. */
  trainees: ReadonlySet<string>;
}

/** People in a track, among `personIds` when given. */
export async function openTraineeIds(
  db: DbOrTx,
  personIds?: readonly string[],
  day: Date = toParisDay(),
): Promise<Set<string>> {
  if (personIds?.length === 0) return new Set();
  const only = personIds ? Prisma.sql`AND p.id = ANY(${[...personIds]}::text[])` : Prisma.empty;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p WHERE ${inTrackSql(day)} ${only}`;
  return new Set(rows.map((r) => r.id));
}

// ---------------------------------------------------------------------------
// Opening and closing
// ---------------------------------------------------------------------------

/** What has just happened to the person in the transaction. */
export type TrackEvent =
  | "NIVOL_ADDED"
  | "NIVOL_UNDONE"
  | "LEFT"
  | "RETURNED"
  /** A PSE result was entered, corrected or cancelled. */
  | "PSE_RESULT"
  | "IMPORTED";

/** Ends after which a new NIVOL, or « Suivre jusqu'au PSE », takes the same track up again. */
const RESUMABLE: readonly TraineeEndReason[] = ["LEFT", "INTEGRATION_UNDONE", "NOT_AIMING"];

interface Writer {
  userId: string | null;
}

/** Locks the track, then reads the person and her latest track. */
async function lockTrack(tx: Tx, personId: string, day: Date) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`track:${personId}`}))`;
  const [person] = await tx.$queryRaw<
    { status: PersonStatus; archived: boolean; holdsPse: boolean }[]
  >`
    SELECT p.status::text AS status, p.archived_at IS NOT NULL AS archived,
      ${heldSql("PSE", day)} AS "holdsPse"
    FROM persons p WHERE p.id = ${personId}`;
  // The open one if any, otherwise the last that ended.
  const last = await tx.traineeTrack.findFirst({
    where: { personId },
    orderBy: [{ endedOn: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }, { id: "desc" }],
  });
  return { person, last, open: last?.endedOn === null ? last : null };
}
type Track = NonNullable<Awaited<ReturnType<typeof lockTrack>>["last"]>;

async function updateTrack(
  tx: Tx,
  audit: AuditRecorder,
  writer: Writer,
  before: Track,
  data: Partial<Pick<Track, "gearPlannedOn" | "gearDoneOn" | "endedOn" | "endReason">>,
): Promise<void> {
  const after = await tx.traineeTrack.update({
    where: { id: before.id },
    data: { ...data, updatedById: writer.userId },
  });
  audit.updated("TraineeTrack", before.id, before, after);
}

const closeTrack = (
  tx: Tx,
  audit: AuditRecorder,
  writer: Writer,
  track: Track,
  day: Date,
  endReason: TraineeEndReason,
) =>
  updateTrack(tx, audit, writer, track, {
    endedOn: track.startedOn.getTime() > day.getTime() ? track.startedOn : day,
    endReason,
  });

/** Start and gear dates are kept. */
const reopenTrack = (tx: Tx, audit: AuditRecorder, writer: Writer, track: Track) =>
  updateTrack(tx, audit, writer, track, { endedOn: null, endReason: null });

/**
 * Ended by a PSE that was corrected since: with the passes left, she did not
 * hold the PSE the day the track ended (`heldSql`). A pass that expired after
 * that day still counts, and an undated one when no dated one exists.
 */
async function endedByLostPse(tx: Tx, track: Track | null): Promise<boolean> {
  if (track?.endReason !== "PSE_OBTAINED" || !track.endedOn) return false;
  const [person] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT ${heldSql("PSE", track.endedOn)} AS held FROM persons p WHERE p.id = ${track.personId}`;
  return person?.held === false;
}

/** Takes her latest track up again when its end allows it, otherwise opens a new one. */
async function openTrack(
  tx: Tx,
  audit: AuditRecorder,
  writer: Writer,
  personId: string,
  day: Date,
  last: Track | null,
): Promise<void> {
  if (last?.endReason && (RESUMABLE.includes(last.endReason) || (await endedByLostPse(tx, last)))) {
    await reopenTrack(tx, audit, writer, last);
    return;
  }
  const track = await tx.traineeTrack.create({
    data: {
      personId,
      startedOn: day,
      createdById: writer.userId,
      updatedById: writer.userId,
    },
  });
  audit.created("TraineeTrack", track.id, track);
}

/**
 * Puts the track of a person in line with what the transaction has just
 * written. Call it at the end, after every other lock; several people: by
 * sorted id. A second call writes nothing.
 *
 * Whatever the event, an open track closes when she holds a valid PSE, has
 * left or is a candidate again. A track opens or reopens for three events only:
 * - `NIVOL_ADDED`: opens, or takes the former track up again;
 * - `RETURNED`: reopens a track ended by the departure, or by a PSE corrected
 *   while she was away, never creates one;
 * - `PSE_RESULT`: reopens a track ended by the PSE when no pass that was valid
 *   that day is left. An expiry alone reopens nothing.
 */
export async function settleTrack(
  tx: Tx,
  audit: AuditRecorder,
  actor: Writer,
  personId: string,
  day: Date,
  event: TrackEvent,
): Promise<void> {
  const { person, last, open } = await lockTrack(tx, personId, day);
  if (!person) return;
  const reason: TraineeEndReason | null = person.holdsPse
    ? "PSE_OBTAINED"
    : person.status === "LEFT"
      ? "LEFT"
      : person.status === "CANDIDATE"
        ? "INTEGRATION_UNDONE"
        : null;
  if (open) {
    if (reason) await closeTrack(tx, audit, actor, open, day, reason);
    return;
  }
  if (reason || person.archived) return;
  switch (event) {
    case "NIVOL_ADDED":
      await openTrack(tx, audit, actor, personId, day, last);
      return;
    case "RETURNED":
      if (last && (last.endReason === "LEFT" || (await endedByLostPse(tx, last))))
        await reopenTrack(tx, audit, actor, last);
      return;
    case "PSE_RESULT":
      if (last && (await endedByLostPse(tx, last))) await reopenTrack(tx, audit, actor, last);
      return;
    case "NIVOL_UNDONE":
    case "LEFT":
    case "IMPORTED":
      return;
  }
}

/**
 * After an import, at the end of its transaction: closes the open tracks of
 * people who left or passed the PSE. The import opens none.
 */
export async function settleImportedTracks(
  tx: Tx,
  audit: AuditRecorder,
  actor: Writer,
  day: Date,
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p JOIN trainee_tracks tt ON tt.person_id = p.id
    WHERE tt.ended_on IS NULL AND (
      p.status IN ('LEFT'::"PersonStatus", 'CANDIDATE'::"PersonStatus")
      OR ${heldSql("PSE", day)})`;
  for (const id of rows.map((r) => r.id).sort())
    await settleTrack(tx, audit, actor, id, day, "IMPORTED");
}

// ---------------------------------------------------------------------------
// By hand
// ---------------------------------------------------------------------------

async function authorizeTrack(db: DbOrTx, actor: Actor, personId: string, day: Date) {
  const facts = await loadPersonFacts(db, personId, day);
  if (!facts) throw invalid("Personne introuvable.");
  authorize(actor, "trainee.manage", { person: facts });
}

/** She cannot leave, be archived nor purged until the end; then her track. */
async function lockPersonAndTrack(tx: Tx, personId: string, day: Date) {
  await tx.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR SHARE`;
  const { person, last, open } = await lockTrack(tx, personId, day);
  if (!person) throw invalid("Personne introuvable.");
  return { person, last, open };
}

/** Her open track, when she is in one (`inTrackSql`). */
async function trackToEdit(tx: Tx, personId: string, day: Date): Promise<Track> {
  const { person, open } = await lockPersonAndTrack(tx, personId, day);
  const gone = person.archived || person.status === "LEFT" || person.status === "CANDIDATE";
  if (!open || gone || person.holdsPse) throw invalid(NOT_IN_TRACK);
  return open;
}

/** « Suivre jusqu'au PSE ». A second click changes nothing. */
export async function startTrack(
  db: Db,
  actor: Actor,
  input: { personId: string },
  day: Date = toParisDay(),
): Promise<void> {
  const { personId } = input;
  await authorizeTrack(db, actor, personId, day);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const { person, last, open } = await lockPersonAndTrack(tx, personId, day);
    if (person.archived || (person.status !== "ACTIVE" && person.status !== "PAUSED"))
      throw invalid("Seule une personne active ou en pause peut être suivie jusqu'au PSE.");
    if (person.holdsPse) throw invalid("Cette personne a déjà un PSE valide.");
    if (!open) await openTrack(tx, audit, actor, personId, day, last);
  });
}

/** « Ne vise pas le PSE ». Her registration and her request for the PSE stay. */
export async function stopTrack(
  db: Db,
  actor: Actor,
  input: { personId: string },
  day: Date = toParisDay(),
): Promise<void> {
  await authorizeTrack(db, actor, input.personId, day);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const track = await trackToEdit(tx, input.personId, day);
    await closeTrack(tx, audit, actor, track, day, "NOT_AIMING");
  });
}

export type GearInput = {
  personId: string;
  /** What the window showed. */
  seen: TraineeSteps["gear"];
} & ({ step: "PLANNED" | "DONE"; on: Date } | { step: "CLEARED" });

const sameGear = (a: TraineeSteps["gear"], b: TraineeSteps["gear"]) =>
  a.state === b.state && a.on?.getTime() === b.on?.getTime();

/**
 * « Découverte du matériel »: a day to come (which takes a validation back),
 * the day it was done, or neither. Refused when the gear is no longer what the
 * window showed. One exception, the same save sent twice: nothing to write.
 */
export async function setGear(
  db: Db,
  actor: Actor,
  input: GearInput,
  day: Date = toParisDay(),
): Promise<void> {
  await authorizeTrack(db, actor, input.personId, day);
  if (input.step === "PLANNED" && input.on.getTime() < day.getTime())
    throw invalid("Choisis une date à partir d'aujourd'hui.");
  if (input.step === "DONE" && input.on.getTime() > day.getTime())
    throw invalid("Cette date est dans le futur.");
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const track = await trackToEdit(tx, input.personId, day);
    const data =
      input.step === "PLANNED"
        ? { gearPlannedOn: input.on, gearDoneOn: null }
        : input.step === "DONE"
          ? { gearDoneOn: input.on }
          : { gearPlannedOn: null, gearDoneOn: null };
    const now = gearStep(track);
    if (sameGear(now, gearStep({ ...track, ...data }))) return;
    if (!sameGear(now, input.seen))
      throw invalid("Le matériel a changé entre-temps. Recharge la page.");
    await updateTrack(tx, audit, actor, track, data);
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface TraineeState {
  startedOn: Date;
  gearPlannedOn: Date | null;
  gearDoneOn: Date | null;
  steps: TraineeSteps;
  /** `awaitsPresence`. */
  presenceAwaited: boolean;
}

/**
 * On `persons p`: she comes back, and the candidacy still open keeps her from
 * the PSE, unless she has her NIVOL and a valid PSE.
 */
const comesBackSql = (day: Date) => Prisma.sql`(
  EXISTS (SELECT 1 FROM candidacies c WHERE c.person_id = p.id AND c.closed_at IS NULL)
  AND (p.nivol IS NULL OR NOT ${heldSql("PSE", day)}))`;

/** Open tracks of these people with their steps, in a fixed number of queries. */
export async function loadTracks(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
  /** Core codes of the settings, when the caller has read them already. */
  knownCodes?: readonly string[],
): Promise<Map<string, TraineeState>> {
  if (personIds.length === 0) return new Map();
  const coreTrainingCodes = knownCodes ?? (await automationSettings(db)).coreTrainingCodes;
  const codes = [...new Set(coreCodesFor(coreTrainingCodes, true))];
  const inList = { in: [...personIds] };
  const references = await db.referenceItem.findMany({
    where: { code: { in: [...codes, ...PSE_CODES] } },
    select: { id: true, code: true, label: true, active: true },
  });
  const [tracks, records, posts] = await Promise.all([
    db.$queryRaw<
      (Omit<TraineeState, "steps" | "presenceAwaited"> & {
        personId: string;
        arrivalOpen: boolean;
      })[]
    >`
      SELECT p.id AS "personId", tt.started_on AS "startedOn",
        tt.gear_planned_on AS "gearPlannedOn", tt.gear_done_on AS "gearDoneOn",
        ${comesBackSql(day)} AS "arrivalOpen"
      FROM trainee_tracks tt JOIN persons p ON p.id = tt.person_id
      WHERE tt.ended_on IS NULL AND p.id = ANY(${[...personIds]}::text[])`,
    db.trainingRecord.findMany({
      where: {
        personId: inList,
        referenceId: { in: references.map((r) => r.id) },
        cancelledAt: null,
      },
      select: {
        id: true,
        personId: true,
        referenceId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        session: { select: { id: true, startDate: true, endDate: true, cancelledAt: true } },
      },
    }),
    db.missionAttendance.findMany({
      where: {
        personId: inList,
        role: "TRAINEE",
        removedAt: null,
        mission: { type: "POSTE", cancelledAt: null },
      },
      select: {
        personId: true,
        state: true,
        role: true,
        removedAt: true,
        mission: {
          select: { id: true, type: true, name: true, date: true, cancelledAt: true },
        },
      },
    }),
  ]);
  const recordsBy = new Map<string, StepRecord[]>();
  for (const { personId, referenceId, ...record } of records) {
    const key = `${personId}:${referenceId}`;
    recordsBy.set(key, [...(recordsBy.get(key) ?? []), record]);
  }
  const postsBy = new Map<string, TraineePost[]>();
  for (const { personId, ...post } of posts)
    postsBy.set(personId, [...(postsBy.get(personId) ?? []), post]);
  const byCode = new Map(references.map((r) => [r.code, r]));

  return new Map(
    tracks.map(({ personId, arrivalOpen, ...track }) => {
      const linesOf = (referenceId: string) => recordsBy.get(`${personId}:${referenceId}`) ?? [];
      const herPosts = postsBy.get(personId) ?? [];
      const steps = traineeSteps(
        {
          ...track,
          arrivalOpen,
          modules: codes.flatMap((code) => {
            const reference = byCode.get(code);
            if (!reference) return [];
            const { id: referenceId, label, active } = reference;
            return [{ referenceId, code, label, active, records: linesOf(referenceId) }];
          }),
          posts: herPosts,
          pse: references.filter((r) => PSE_CODES.includes(r.code)).flatMap((r) => linesOf(r.id)),
        },
        day,
      );
      return [personId, { ...track, steps, presenceAwaited: awaitsPresence(herPosts, day) }];
    }),
  );
}

/**
 * Who, among these people, cannot be registered for the PSE: a trainee whose
 * modules, gear and post are not all in order, a candidate, or somebody who
 * comes back and whose candidacy is still open, unless she has her NIVOL and a
 * valid PSE. To call inside the transaction, after its locks; it takes none.
 * The refusal is written with `pseRefusal` (`../trainees.ts`): it is not a
 * warning, and accepting the warnings does not lift it.
 */
export async function pseGate(
  tx: DbOrTx,
  personIds: readonly string[],
  day: Date,
  known?: TraineeContext,
): Promise<PseBlock[]> {
  const ids = [...new Set(personIds)];
  if (ids.length === 0) return [];
  const rows = await tx.$queryRaw<
    { id: string; name: string; hasNivol: boolean; candidate: boolean; comesBack: boolean }[]
  >`
    SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.nivol IS NOT NULL AS "hasNivol",
      p.status = 'CANDIDATE'::"PersonStatus" AS candidate,
      ${comesBackSql(day)} AS "comesBack"
    FROM persons p WHERE p.id = ANY(${ids}::text[])`;
  const people = new Map(rows.map((p) => [p.id, p]));
  const trainees = known?.trainees ?? (await openTraineeIds(tx, ids, day));
  const inTrack = ids.filter((id) => trainees.has(id));
  const tracks = await loadTracks(tx, inTrack, day, known?.coreTrainingCodes);
  return ids.flatMap((personId): PseBlock[] => {
    const person = people.get(personId);
    if (!person) return [];
    const missing: PseBlock["missing"] =
      person.candidate || person.comesBack
        ? [{ kind: person.hasNivol ? "ARRIVAL" : "NIVOL" }]
        : (tracks.get(personId)?.steps.missing ?? []);
    if (missing.length === 0) return [];
    return [{ personId, name: person.name, missing }];
  });
}

/** The four cards of the list. */
export type TraineeFilter = "MODULES" | "GEAR" | "POST" | "PSE";

const FILTERS: Record<TraineeFilter, (steps: TraineeSteps) => boolean> = {
  /** « Tronc commun, à programmer » */
  MODULES: ({ modules }) => modules.some((m) => m.state !== "DONE" && m.state !== "PLANNED"),
  /** « Matériel, à découvrir » */
  GEAR: ({ gear }) => gear.state === "MISSING",
  /** « Poste, à trouver »: once the gear is done. */
  POST: ({ gear, post }) => gear.state === "DONE" && post.state === "MISSING",
  /** « PSE, prêts ou inscrits » */
  PSE: ({ ready, pse }) => ready || pse.state === "REGISTERED",
};

export interface TraineeRow extends Omit<TraineeState, "presenceAwaited"> {
  personId: string;
  ref: string;
  name: string;
  status: PersonStatus;
  /** Live comments of her journal. */
  comments: number;
}

export interface TraineeBoard {
  rows: TraineeRow[];
  /** Before the filter; each count is the number of rows its filter gives. */
  total: number;
  counts: Record<TraineeFilter, number>;
  /** People in a track who are suspended or inactive. */
  withdrawn: number;
}

/**
 * The trainees active or paused, or the suspended and inactive ones
 * (`withdrawn`), by name.
 */
export async function traineeBoard(
  db: DbOrTx,
  actor: Actor,
  options: { filter?: TraineeFilter; withdrawn?: boolean } = {},
  day: Date = toParisDay(),
): Promise<TraineeBoard> {
  if (!canSome(actor, "trainee.manage")) authorize(actor, "trainee.manage");
  const { newVolunteerMonths } = await numericSettings(db);
  const people = await db.$queryRaw<
    { id: string; ref: string; firstName: string; lastName: string; status: PersonStatus }[]
  >`
    SELECT p.id, p.ref, p.first_name AS "firstName", p.last_name AS "lastName",
      p.status::text AS status
    FROM persons p
    WHERE ${visibleSql(actor, "trainee.manage", { day, newVolunteerMonths })} AND ${inTrackSql(day)}
    ORDER BY p.last_name, p.first_name, p.ref`;
  const isWithdrawn = (p: { status: PersonStatus }) =>
    p.status === "SUSPENDED" || p.status === "INACTIVE";
  const shown = people.filter((p) => isWithdrawn(p) === (options.withdrawn ?? false));
  const ids = shown.map((p) => p.id);
  const [tracks, comments] = await Promise.all([
    loadTracks(db, ids, day),
    db.personComment.groupBy({
      by: ["personId"],
      where: { personId: { in: ids }, archivedAt: null },
      _count: true,
    }),
  ]);
  const commentsBy = new Map(comments.map((c) => [c.personId, c._count]));
  const all = shown.flatMap((p): TraineeRow[] => {
    const track = tracks.get(p.id);
    if (!track) return [];
    return [
      {
        personId: p.id,
        ref: p.ref,
        name: `${p.firstName} ${p.lastName}`,
        status: p.status,
        comments: commentsBy.get(p.id) ?? 0,
        ...track,
      },
    ];
  });
  const matching = (filter: TraineeFilter) => all.filter((r) => FILTERS[filter](r.steps));
  return {
    rows: options.filter ? matching(options.filter) : all,
    total: all.length,
    counts: {
      MODULES: matching("MODULES").length,
      GEAR: matching("GEAR").length,
      POST: matching("POST").length,
      PSE: matching("PSE").length,
    },
    withdrawn: people.filter(isWithdrawn).length,
  };
}

export interface TraineePage extends Omit<TraineeState, "presenceAwaited"> {
  /** An open request for the PSE: it stays after « Ne vise pas le PSE ». */
  pseWish: boolean;
}

/** The page of a trainee; null when she is not in a track. */
export async function traineePage(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  day: Date = toParisDay(),
): Promise<TraineePage | null> {
  authorize(actor, "trainee.manage", { person: facts });
  const inTrack = await openTraineeIds(db, [personId], day);
  const track = (await loadTracks(db, [...inTrack], day)).get(personId);
  if (!track) return null;
  const wishes = await db.trainingWish.count({
    where: {
      personId,
      status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] },
      reference: { code: { in: [...PSE_CODES] } },
    },
  });
  return { ...track, pseWish: wishes > 0 };
}
