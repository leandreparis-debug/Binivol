import { Prisma } from "@/generated/prisma/client";
import type {
  Profile,
  ReferenceCategory,
  ReferenceKind,
  TrainingResult,
  TrainingWishStatus,
} from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { withAudit, type Actor as AuditActor } from "../audit";
import type { Db, DbOrTx } from "../db";
import { DomainError } from "../errors";
import { notifyUrgence, type UrgenceOutcome } from "./urgence";
import { authorize, can, canSome } from "../policy/can";
import {
  loadFunctionFacts,
  loadPersonFacts,
  loadPersonFactsMany,
  newVolunteerMonths,
} from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import {
  functionState,
  isValidState,
  trainingState,
  type QualificationStatus,
} from "../qualification";
import { computeExpiresAt } from "../reference";
import { agesOf } from "../sensitive";
import { numericSettings } from "../settings";
import { directoryTerms, termSql } from "./directory";
import type { Returns } from "../trainingNeeds";
import { appointmentWarnings, trainingWarnings, warningsKey, type Warning } from "../warnings";
import {
  addTrainingDate,
  assertCanRegister,
  assertMissPossible,
  attachLines,
  attachOrphans,
  cancelTrainingDate,
  closeWish,
  covers,
  DATE_CANCELLED,
  DATE_CHANGED,
  ensureTrainingDate,
  hasMoved,
  liveSessionId,
  lockLines,
  lockPersons,
  lockTrainings,
  LINE_NOT_FOUND,
  placeOnDate,
  settleWish,
  writableLine,
  writeResult,
  type TrainingLineRow,
} from "./trainingDates";
import { loadReturns } from "./trainingNeeds";

/**
 * Trainings, competences and appointments (step 10, docs/formations.md).
 * Pegass is the reference for diplomas: Binivol reflects, it delivers nothing.
 * Every write is audited; cancellations are traced, never deleted.
 */

const auditActor = (actor: Actor): AuditActor => ({ userId: actor.userId, label: actor.name });

// ---------------------------------------------------------------------------
// Reference list
// ---------------------------------------------------------------------------

export interface ReferenceOption {
  id: string;
  code: string;
  label: string;
  category: ReferenceCategory;
  kind: ReferenceKind;
  validityMonths: number | null;
  expiresEndOfYear: boolean;
  forbiddenForMinors: boolean;
  managedBy: Profile[];
  active: boolean;
  note: string | null;
  prerequisites: { id: string; code: string; label: string }[];
}

export async function referenceOptions(
  db: DbOrTx,
  options: { includeInactive?: boolean; kind?: ReferenceKind } = {},
): Promise<ReferenceOption[]> {
  const rows = await db.referenceItem.findMany({
    where: {
      ...(options.includeInactive ? {} : { active: true }),
      ...(options.kind ? { kind: options.kind } : {}),
    },
    orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
    include: {
      prerequisites: {
        include: { prerequisite: { select: { id: true, code: true, label: true } } },
      },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    label: r.label,
    category: r.category,
    kind: r.kind,
    validityMonths: r.validityMonths,
    expiresEndOfYear: r.expiresEndOfYear,
    forbiddenForMinors: r.forbiddenForMinors,
    managedBy: r.managedBy,
    active: r.active,
    note: r.note,
    prerequisites: r.prerequisites.map((p) => p.prerequisite),
  }));
}

/** One writer of the reference list at a time: order of the items, prerequisites. */
const lockReferenceList = (tx: DbOrTx) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('reference-list'))`;

/** Refused when a prerequisite asks, directly or not, for the item itself. */
async function assertNoCycle(tx: DbOrTx, itemId: string, prerequisiteIds: readonly string[]) {
  const links = await tx.referenceItemPrerequisite.findMany();
  const seen = new Set<string>();
  const next = [...prerequisiteIds];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (id === itemId) {
      throw new DomainError("INVALID_DATA", "Ces prérequis tournent en boucle.");
    }
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(...links.filter((l) => l.itemId === id).map((l) => l.prerequisiteId));
  }
}

/** « Ajouter une formation » (`reference.manage`): a training, last of the list. */
export async function createReferenceItem(
  db: Db,
  actor: Actor,
  input: {
    code: string;
    label: string;
    category: ReferenceCategory;
    validityMonths: number | null;
    expiresEndOfYear: boolean;
    forbiddenForMinors: boolean;
    prerequisiteIds: string[];
  },
): Promise<string> {
  authorize(actor, "reference.manage");
  if (!/^[A-Z0-9_]{2,20}$/.test(input.code)) {
    throw new DomainError("INVALID_DATA", "Code invalide : 2 à 20 majuscules, chiffres ou « _ ».");
  }
  const { prerequisiteIds, ...data } = input;
  const wanted = [...new Set(prerequisiteIds)];
  const creation = withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockReferenceList(tx);
    const known = await tx.referenceItem.count({
      where: { id: { in: wanted }, kind: "TRAINING" },
    });
    if (known < wanted.length) throw new DomainError("INVALID_DATA", "Prérequis introuvable.");
    const last = await tx.referenceItem.aggregate({ _max: { sortOrder: true } });
    const row = await tx.referenceItem.create({
      data: {
        ...data,
        kind: "TRAINING",
        sortOrder: (last._max.sortOrder ?? 0) + 1,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("ReferenceItem", row.id, row);
    for (const id of wanted) {
      await tx.referenceItemPrerequisite.create({
        data: { itemId: row.id, prerequisiteId: id },
      });
      audit.log({
        action: "UPDATE",
        entity: "ReferenceItem",
        entityId: row.id,
        field: "prerequisites",
        newValue: id,
      });
    }
    return row.id;
  });
  return creation.catch((error: unknown) => {
    // The only unique value typed by the user.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("INVALID_DATA", "Ce code existe déjà.");
    }
    throw error;
  });
}

/** What the edit dialog showed of an item. */
export interface SeenReference {
  label: string;
  category: string;
  validityMonths: number | null;
  expiresEndOfYear: boolean;
  forbiddenForMinors: boolean;
  managedBy: string[];
  active: boolean;
  prerequisiteIds: string[];
}

/** Lists are compared whatever their order. */
const fingerprint = (v: SeenReference) =>
  JSON.stringify([
    v.label,
    v.category,
    v.validityMonths,
    v.expiresEndOfYear,
    v.forbiddenForMinors,
    [...v.managedBy].sort(),
    v.active,
    [...v.prerequisiteIds].sort(),
  ]);

/** Edits a reference item (`reference.manage`). Never deleted: `active` instead. */
export async function updateReferenceItem(
  db: Db,
  actor: Actor,
  input: {
    id: string;
    label: string;
    category: ReferenceCategory;
    validityMonths: number | null;
    expiresEndOfYear: boolean;
    forbiddenForMinors: boolean;
    managedBy: Profile[];
    active: boolean;
    prerequisiteIds: string[];
    /** The page may be old: refused when the item is no longer as shown. */
    seen?: SeenReference;
  },
): Promise<void> {
  authorize(actor, "reference.manage");
  if (input.prerequisiteIds.includes(input.id)) {
    throw new DomainError("INVALID_DATA", "Une formation ne peut pas être son propre prérequis.");
  }
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockReferenceList(tx);
    if (input.seen) {
      const now = await tx.referenceItem.findUniqueOrThrow({
        where: { id: input.id },
        include: { prerequisites: { select: { prerequisiteId: true } } },
      });
      const prerequisiteIds = now.prerequisites.map((p) => p.prerequisiteId);
      if (fingerprint({ ...now, prerequisiteIds }) !== fingerprint(input.seen)) {
        throw new DomainError("INVALID_DATA", "Cette formation a changé. Recharge la page.");
      }
    }
    await assertNoCycle(tx, input.id, input.prerequisiteIds);
    // No result is entered with the old validity while the lines are recomputed.
    await lockTrainings(tx, [input.id]);
    const before = await tx.referenceItem.findUniqueOrThrow({ where: { id: input.id } });
    if (before.kind === "TRAINING" && input.managedBy.length > 0) {
      throw new DomainError(
        "INVALID_DATA",
        "Seule une fonction peut indiquer par qui elle est nommée.",
      );
    }
    const after = await tx.referenceItem.update({
      where: { id: input.id },
      data: {
        label: input.label,
        category: input.category,
        validityMonths: input.validityMonths,
        expiresEndOfYear: input.expiresEndOfYear,
        forbiddenForMinors: input.forbiddenForMinors,
        managedBy: input.managedBy,
        active: input.active,
        updatedById: actor.userId,
      },
    });
    audit.updated("ReferenceItem", input.id, before, after);
    const current = await tx.referenceItemPrerequisite.findMany({ where: { itemId: input.id } });
    const wanted = new Set(input.prerequisiteIds);
    for (const c of current) {
      if (!wanted.has(c.prerequisiteId)) {
        // A link of the reference configuration (no history of its own): removed, audited.
        await tx.referenceItemPrerequisite.delete({
          where: { itemId_prerequisiteId: { itemId: c.itemId, prerequisiteId: c.prerequisiteId } },
        });
        audit.log({
          action: "UPDATE",
          entity: "ReferenceItem",
          entityId: input.id,
          field: "prerequisites",
          oldValue: c.prerequisiteId,
        });
      }
    }
    for (const id of wanted) {
      if (current.some((c) => c.prerequisiteId === id)) continue;
      await tx.referenceItemPrerequisite.create({
        data: { itemId: input.id, prerequisiteId: id },
      });
      audit.log({
        action: "UPDATE",
        entity: "ReferenceItem",
        entityId: input.id,
        field: "prerequisites",
        newValue: id,
      });
    }
    // Validity changed: every live line is recomputed.
    if (
      before.validityMonths !== after.validityMonths ||
      before.expiresEndOfYear !== after.expiresEndOfYear
    ) {
      const passed = { referenceId: input.id, result: "PASSED" as const, cancelledAt: null };
      // The persons before their lines, as every write (`trainingDates.ts`).
      await lockPersons(
        tx,
        (await tx.trainingRecord.findMany({ where: passed, select: { personId: true } })).map(
          (r) => r.personId,
        ),
      );
      const records = await tx.trainingRecord.findMany({
        where: passed,
        select: { id: true, date: true },
      });
      for (const r of records) {
        await tx.trainingRecord.update({
          where: { id: r.id },
          data: { expiresAt: computeExpiresAt(after, r.date) },
        });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface SessionRow {
  id: string;
  code: string;
  label: string;
  startDate: Date;
  endDate: Date | null;
  place: string | null;
  pegassUrl: string | null;
  registered: number;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

export async function listSessions(
  db: DbOrTx,
  actor: Actor,
  when: "upcoming" | "past",
  day: Date = toParisDay(),
): Promise<SessionRow[]> {
  authorize(actor, "trainingSession.manage");
  const rows = await db.trainingSession.findMany({
    where: when === "upcoming" ? { startDate: { gte: day } } : { startDate: { lt: day } },
    orderBy: { startDate: when === "upcoming" ? "asc" : "desc" },
    take: 100,
    include: {
      reference: { select: { code: true, label: true } },
      _count: { select: { records: { where: { cancelledAt: null } } } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.reference.code,
    label: r.reference.label,
    startDate: r.startDate,
    endDate: r.endDate,
    place: r.place,
    pegassUrl: r.pegassUrl,
    registered: r._count.records,
    cancelledAt: r.cancelledAt,
    cancelReason: r.cancelReason,
  }));
}

/** « Nouvelle session » of the old screen, until « Ajouter une date » replaces it. */
export async function createSession(
  db: Db,
  actor: Actor,
  input: Parameters<typeof addTrainingDate>[2],
): Promise<string> {
  return (await addTrainingDate(db, actor, input)).id;
}

/** « Annuler la session » of the old screen, until « Cette date est annulée » replaces it. */
export async function cancelSession(
  db: Db,
  actor: Actor,
  input: { sessionId: string; reason: string },
): Promise<void> {
  await cancelTrainingDate(db, actor, input);
}

export interface SessionDetail extends SessionRow {
  referenceId: string;
  /** Also the lines of this day without a session: they join the date at its next write. */
  lines: ({
    id: string;
    personId: string;
    ref: string;
    firstName: string;
    lastName: string;
    result: TrainingResult;
    date: Date | null;
    cancelledAt: Date | null;
    archived: boolean;
  } & Returns)[];
  waiting: WishRow[];
}

export async function sessionDetail(
  db: DbOrTx,
  actor: Actor,
  sessionId: string,
  day: Date = toParisDay(),
): Promise<SessionDetail | null> {
  authorize(actor, "trainingSession.manage");
  const include = {
    person: { select: { id: true, ref: true, firstName: true, lastName: true, archivedAt: true } },
  } as const;
  const s = await db.trainingSession.findUnique({
    where: { id: sessionId },
    include: {
      reference: { select: { code: true, label: true } },
      records: {
        orderBy: [{ cancelledAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
        include,
      },
    },
  });
  if (!s) return null;
  const joining = s.cancelledAt
    ? []
    : await db.trainingRecord.findMany({
        where: {
          referenceId: s.referenceId,
          date: s.startDate,
          sessionId: null,
          cancelledAt: null,
          result: { in: ["REGISTERED", "TO_CONFIRM"] },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include,
      });
  const live = s.records.filter((r) => r.cancelledAt === null);
  const lines = [...live, ...joining, ...s.records.filter((r) => r.cancelledAt !== null)];
  const returns = await loadReturns(
    db,
    lines.map((r) => ({ ...r, date: { ...s, sessionId: s.id } })),
    day,
  );
  const waiting = (await waitingLists(db, actor, { referenceId: s.referenceId })).flatMap(
    (g) => g.wishes,
  );
  return {
    id: s.id,
    referenceId: s.referenceId,
    code: s.reference.code,
    label: s.reference.label,
    startDate: s.startDate,
    endDate: s.endDate,
    place: s.place,
    pegassUrl: s.pegassUrl,
    registered: live.length + joining.length,
    cancelledAt: s.cancelledAt,
    cancelReason: s.cancelReason,
    lines: lines.map((r) => ({
      id: r.id,
      personId: r.person.id,
      ref: r.person.ref,
      firstName: r.person.firstName,
      lastName: r.person.lastName,
      result: r.result,
      date: r.date,
      cancelledAt: r.cancelledAt,
      archived: r.person.archivedAt !== null,
      comesBack: false,
      comesBackAfterMiss: false,
      ...returns.get(r.id),
    })),
    waiting: waiting.filter((w) => w.status !== "SCHEDULED"),
  };
}

// ---------------------------------------------------------------------------
// Group entry (and single entry): warnings first, then one transaction
// ---------------------------------------------------------------------------

export interface GroupEntryInput {
  referenceId: string;
  /** Obtention date (PASSED), or date of the training; null when unknown. */
  date: Date | null;
  result: "REGISTERED" | "PASSED" | "FAILED" | "ABSENT" | "TO_CONFIRM";
  personIds: string[];
  sessionId?: string | null;
  /** First day of that date as the page displayed it: refused when it moved since. */
  seenDate?: Date | null;
  place?: string | null;
  comment?: string | null;
  /** Key of the warnings the user accepted (« Enregistrer quand même »). */
  acceptedWarnings?: string | null;
}

export type GroupEntryResult =
  | { saved: true; recordIds: string[]; warnings: Warning[]; urgence: UrgenceOutcome }
  | { saved: false; warnings: Warning[]; warningsKey: string };

/** States of every competence of these people on `day` (prerequisites, Trouver). */
async function validCodesOf(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
  alertDays: number,
): Promise<Map<string, Set<string>>> {
  const [records, appointments] = await Promise.all([
    db.trainingRecord.findMany({
      where: { personId: { in: [...personIds] }, cancelledAt: null },
      select: {
        personId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        reference: { select: { code: true } },
        session: { select: { startDate: true } },
      },
    }),
    db.appointment.findMany({
      where: { personId: { in: [...personIds] }, cancelledAt: null },
      select: {
        personId: true,
        startDate: true,
        endDate: true,
        cancelledAt: true,
        reference: { select: { code: true } },
      },
    }),
  ]);
  const out = new Map<string, Set<string>>(personIds.map((id) => [id, new Set<string>()]));
  const byKey = new Map<string, typeof records>();
  for (const r of records) {
    const key = `${r.personId}|${r.reference.code}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  }
  for (const [key, rs] of byKey) {
    const [personId = "", code = ""] = key.split("|");
    const state = trainingState(
      rs.map((r) => ({ ...r, sessionStart: r.session?.startDate ?? null })),
      day,
      alertDays,
    );
    if (isValidState(state.status)) out.get(personId)?.add(code);
  }
  for (const a of appointments) {
    if (functionState([a], day).status === "FUNCTION_ACTIVE")
      out.get(a.personId)?.add(a.reference.code);
  }
  return out;
}

/**
 * Records one training for a group (« saisie de groupe »): the warnings of
 * the whole group are computed at once; if any, nothing is written until the
 * same warnings are accepted. Everything happens in one transaction, under the
 * lock of the training, so the warnings describe what is really written. The
 * codes of the accepted ones go to the audit. Real errors (a person not visible, archived,
 * a cancelled date) block.
 *
 * With `REGISTERED` and a date, the people join the live date of that day
 * (created when needed), their request follows, an undated registration gets
 * this date, and those already registered on it are left as they are.
 */
export async function recordTrainingGroup(
  db: Db,
  actor: Actor,
  input: GroupEntryInput,
  today: Date = toParisDay(),
): Promise<GroupEntryResult> {
  const ids = [...new Set(input.personIds)];
  if (ids.length === 0) throw new DomainError("INVALID_DATA", "Choisis au moins une personne.");
  if (ids.length > 60) throw new DomainError("INVALID_DATA", "60 personnes au plus par saisie.");
  const facts = await loadPersonFactsMany(db, ids, today);
  for (const id of ids) {
    const f = facts.get(id);
    if (!f) throw new DomainError("INVALID_DATA", "Personne introuvable.");
    authorize(actor, "training.write", { person: f });
  }
  const { alertDays } = await numericSettings(db);
  const registering = input.result === "REGISTERED";

  const outcome = await withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockTrainings(tx, [input.referenceId]);
    const reference = await tx.referenceItem.findUnique({
      where: { id: input.referenceId },
      include: {
        prerequisites: { include: { prerequisite: { select: { code: true, label: true } } } },
      },
    });
    if (reference?.kind !== "TRAINING") {
      throw new DomainError("INVALID_DATA", "Choisis une formation (pas une fonction).");
    }
    const chosen = input.sessionId
      ? await tx.trainingSession.findUnique({ where: { id: input.sessionId } })
      : null;
    if (input.sessionId && chosen?.referenceId !== reference.id) {
      throw new DomainError("INVALID_DATA", "Date introuvable pour cette formation.");
    }
    if (chosen?.cancelledAt) throw new DomainError("INVALID_DATA", DATE_CANCELLED);
    if (chosen && input.seenDate && input.seenDate.getTime() !== chosen.startDate.getTime())
      throw new DomainError("INVALID_DATA", DATE_CHANGED);
    // A registration on another day than the date opened belongs to that other day.
    const elsewhere =
      chosen !== null &&
      registering &&
      input.date !== null &&
      input.date.getTime() !== chosen.startDate.getTime() &&
      (!covers(chosen, input.date) || (await liveSessionId(tx, reference.id, input.date)) !== null);
    const session = elsewhere ? null : chosen;
    const date = registering
      ? (session?.startDate ?? input.date)
      : (input.date ?? session?.startDate ?? null);
    if (input.result === "FAILED" || input.result === "ABSENT")
      assertMissPossible({ first: session?.startDate, date }, today);

    const locked = await lockPersons(tx, ids);
    if (registering) assertCanRegister(locked, ids);
    else if (locked.length < ids.length)
      throw new DomainError("INVALID_DATA", "Personne introuvable. Recharge la page.");
    const people = await tx.person.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, status: true },
    });
    const valid = await validCodesOf(tx, ids, date ?? today, alertDays);
    const lines = await tx.trainingRecord.findMany({
      where: { personId: { in: ids }, referenceId: reference.id, cancelledAt: null },
      include: { session: { select: { cancelledAt: true, startDate: true } } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    });
    // A registration left on a cancelled date (old version) is not one any more.
    const registrations = lines.filter((l) => l.result === "REGISTERED" && !l.session?.cancelledAt);
    // The day of a registration is that of its date, whatever the line says.
    const dayOf = (l: (typeof lines)[number]) =>
      (l.result === "REGISTERED" ? l.session?.startDate : null) ?? l.date;
    const already = new Set(
      registering
        ? registrations
            .filter(
              (l) =>
                (session !== null && l.sessionId === session.id) ||
                (dayOf(l)?.getTime() ?? null) === (date?.getTime() ?? null),
            )
            .map((l) => l.personId)
        : [],
    );
    if (already.size === ids.length) {
      throw new DomainError(
        "INVALID_DATA",
        date
          ? "Ces personnes sont déjà inscrites à cette date."
          : "Ces personnes sont déjà inscrites.",
      );
    }
    const daysOf = (rows: typeof lines, personId: string) =>
      rows.flatMap((l) => {
        const at = l.personId === personId ? dayOf(l) : null;
        return at ? [at.toISOString().slice(0, 10)] : [];
      });
    const warnings = trainingWarnings(
      {
        reference: {
          code: reference.code,
          label: reference.label,
          prerequisites: reference.prerequisites.map((p) => p.prerequisite),
        },
        date,
        result: input.result,
        today,
      },
      people.map((p) => ({
        id: p.id,
        name: `${p.firstName} ${p.lastName}`,
        status: p.status,
        validCodes: valid.get(p.id) ?? new Set(),
        sameTrainingDates: daysOf(lines, p.id),
        registeredDates: daysOf(registrations, p.id),
      })),
    );
    const key = warningsKey(warnings);
    if (warnings.length > 0 && input.acceptedWarnings !== key) {
      return { saved: false as const, warnings, warningsKey: key };
    }

    let target = session;
    if (registering && date) {
      if (session) await attachOrphans(tx, audit, actor, session);
      else {
        const id = await ensureTrainingDate(tx, audit, actor, {
          referenceId: reference.id,
          day: date,
          place: input.place,
        });
        target = await tx.trainingSession.findUniqueOrThrow({ where: { id } });
      }
    }
    const recordIds: string[] = [];
    // One entry per line, with codes and no name: the purge finds it by the line.
    const accept = (recordId: string, personId: string) => {
      const codes = warnings
        .filter((w) => w.personId === undefined || w.personId === personId)
        .map((w) => w.code);
      if (codes.length > 0)
        audit.log({
          action: "CREATE",
          entity: "TrainingRecord",
          entityId: recordId,
          field: "acceptedWarnings",
          newValue: { personId, codes },
        });
    };
    for (const personId of ids.filter((id) => !already.has(id))) {
      const undated =
        registering && target
          ? registrations.find((l) => l.personId === personId && dayOf(l) === null)
          : undefined;
      if (undated) {
        const { session: _session, ...before } = undated;
        const after = await tx.trainingRecord.update({
          where: { id: undated.id },
          data: {
            sessionId: target?.id ?? null,
            date,
            place: input.place ?? target?.place ?? undated.place,
            pegassUrl: target?.pegassUrl ?? undated.pegassUrl,
            comment: input.comment ?? undated.comment,
            updatedById: actor.userId,
          },
        });
        audit.updated("TrainingRecord", undated.id, before, after);
        recordIds.push(undated.id);
        accept(undated.id, personId);
      } else {
        const row = await tx.trainingRecord.create({
          data: {
            personId,
            referenceId: reference.id,
            sessionId: target?.id ?? null,
            date,
            result: input.result,
            place: input.place ?? target?.place ?? null,
            pegassUrl: target?.pegassUrl ?? null,
            comment: input.comment ?? null,
            expiresAt: input.result === "PASSED" ? computeExpiresAt(reference, date) : null,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
        audit.created("TrainingRecord", row.id, row);
        recordIds.push(row.id);
        accept(row.id, personId);
      }
      if (input.result === "PASSED") await closeWish(tx, audit, actor, personId, reference.id);
      else if (registering && target)
        await settleWish(tx, audit, actor, personId, reference.id, target.id);
    }
    return { saved: true as const, recordIds, warnings, reference, date };
  });
  if (!outcome.saved) return outcome;
  const { recordIds, warnings, reference, date } = outcome;
  // After the transaction: the entry is kept whatever happens to the e-mail.
  const urgence = await notifyUrgence(db, actor, {
    reference,
    result: input.result,
    date,
    recordIds,
  });
  return { saved: true, recordIds, warnings, urgence };
}

/** A line as the page displayed it: its result and its day (null: none). */
export interface SeenLine {
  id: string;
  seenResult: TrainingResult;
  seenDate: Date | null;
}

/**
 * The page may be old: one line that changed refuses the whole batch. The
 * names are for the screen that already shows them, never for the audit.
 */
async function assertAsSeen(
  tx: DbOrTx,
  rows: readonly TrainingLineRow[],
  seen: readonly SeenLine[],
): Promise<void> {
  const namesOf = async (lines: readonly TrainingLineRow[]) =>
    (
      await tx.person.findMany({
        where: { id: { in: lines.map((r) => r.personId) } },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        select: { firstName: true, lastName: true },
      })
    )
      .map((p) => `${p.firstName} ${p.lastName.charAt(0)}.`)
      .join(", ");
  const differ = (test: (row: TrainingLineRow, line: SeenLine) => boolean) =>
    rows.filter((r) => seen.some((l) => l.id === r.id && test(r, l)));
  const changed = differ((r, l) => l.seenResult !== r.result);
  if (changed.length > 0)
    throw new DomainError(
      "INVALID_DATA",
      `Un résultat a changé : ${await namesOf(changed)} Recharge la page.`,
    );
  const moved = differ((r, l) => hasMoved(r, l.seenDate));
  if (moved.length > 0)
    throw new DomainError(
      "INVALID_DATA",
      `La date de ${await namesOf(moved)} a changé. Recharge la page.`,
    );
}

/**
 * Sets the result of lines (one by one or in bulk); `expiresAt` recomputed. A
 * failure or an absence reopens the request. « Inscrit » on another day moves
 * the line, as `moveRegistration` does, and like it tells nothing to Urgence:
 * only a result put back to « Inscrit » does. Lines cancelled meanwhile are
 * left out.
 */
export async function setTrainingResults(
  db: Db,
  actor: Actor,
  input: { lines: SeenLine[]; result: TrainingResult; date: Date | null },
  today: Date = toParisDay(),
): Promise<number> {
  const seen = await db.trainingRecord.findMany({
    where: { id: { in: input.lines.map((l) => l.id) }, cancelledAt: null },
    select: { id: true, personId: true, referenceId: true },
  });
  if (seen.length === 0) throw new DomainError("INVALID_DATA", "Aucune ligne à modifier.");
  const facts = await loadPersonFactsMany(db, [...new Set(seen.map((r) => r.personId))], today);
  for (const r of seen) {
    const f = facts.get(r.personId);
    if (!f) throw new DomainError("INVALID_DATA", "Personne introuvable.");
    authorize(actor, "training.write", { person: f });
  }
  const { result } = input;
  const written = await withAudit(db, auditActor(actor), async (tx, audit) => {
    const rows = (await lockLines(tx, seen)).filter((r) => !r.cancelledAt);
    if (rows.length === 0) throw new DomainError("INVALID_DATA", LINE_NOT_FOUND);
    await assertAsSeen(tx, rows, input.lines);
    const done: {
      id: string;
      reference: (typeof rows)[number]["reference"];
      date: Date | null;
      silent?: boolean;
    }[] = [];
    if (result !== "REGISTERED") {
      // An unclear result would leave her on a date that no longer stands.
      if (result === "TO_CONFIRM" && rows.some((r) => r.session?.cancelledAt))
        throw new DomainError("INVALID_DATA", DATE_CANCELLED);
      await attachLines(tx, audit, actor, rows);
      for (const r of rows) {
        const date = await writeResult(tx, audit, actor, r.id, { result, date: input.date }, today);
        done.push({ id: r.id, reference: r.reference, date });
      }
      return done;
    }
    for (const r of rows) {
      const day = input.date ?? r.session?.startDate ?? r.date;
      if (!input.date && r.session?.cancelledAt)
        throw new DomainError("INVALID_DATA", DATE_CANCELLED);
      if (day) await placeOnDate(tx, audit, actor, r, day);
      else {
        const { reference: _reference, session: _session, ...before } = r;
        const after = await tx.trainingRecord.update({
          where: { id: r.id },
          data: { result, expiresAt: null, updatedById: actor.userId },
        });
        audit.updated("TrainingRecord", r.id, before, after);
      }
      const silent = r.result === "REGISTERED" || r.result === "TO_CONFIRM";
      done.push({ id: r.id, reference: r.reference, date: day, silent });
    }
    return done;
  });
  // One notice per training of the batch, after the transaction.
  const told = written.filter((r) => !r.silent);
  for (const referenceId of new Set(told.map((r) => r.reference.id))) {
    const lines = told.filter((r) => r.reference.id === referenceId);
    const first = lines[0];
    if (!first) continue;
    await notifyUrgence(db, actor, {
      reference: first.reference,
      result,
      date: first.date,
      recordIds: lines.map((r) => r.id),
    });
  }
  return written.length;
}

/**
 * Facts of the person a training line belongs to (resource of the actions
 * that edit one line), or null when the line does not exist.
 */
export async function trainingRecordPersonFacts(
  db: DbOrTx,
  recordId: string,
  today: Date = toParisDay(),
): Promise<PersonFacts | null> {
  const row = await db.trainingRecord.findUnique({
    where: { id: recordId },
    select: { personId: true },
  });
  return row ? loadPersonFacts(db, row.personId, today) : null;
}

/** Cancels a line (reason required): never deleted; a registration reopens the request. */
export async function cancelTrainingRecord(
  db: Db,
  actor: Actor,
  input: { recordId: string; reason: string },
  today: Date = toParisDay(),
): Promise<void> {
  const seen = await writableLine(db, actor, input.recordId, today);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const [row] = await lockLines(tx, [seen]);
    if (!row) throw new DomainError("INVALID_DATA", LINE_NOT_FOUND);
    const { count } = await tx.trainingRecord.updateMany({
      where: { id: row.id, cancelledAt: null },
      data: {
        cancelledAt: new Date(),
        cancelledById: actor.userId,
        cancelReason: input.reason,
        updatedById: actor.userId,
      },
    });
    if (count === 0) throw new DomainError("INVALID_DATA", "Cette ligne est déjà annulée.");
    audit.cancelled("TrainingRecord", row.id, input.reason);
    if (row.result === "REGISTERED")
      await settleWish(tx, audit, actor, row.personId, row.referenceId);
  });
}

// ---------------------------------------------------------------------------
// Waiting lists (training wishes)
// ---------------------------------------------------------------------------

export interface WishRow {
  id: string;
  personId: string;
  ref: string;
  firstName: string;
  lastName: string;
  status: TrainingWishStatus;
  priority: number;
  comment: string | null;
  createdAt: Date;
}

export interface WaitingList {
  referenceId: string;
  code: string;
  label: string;
  wishes: WishRow[];
}

/** Pure order of a waiting list: priority (high first), then seniority. */
export function sortWishes<T extends { priority: number; createdAt: Date }>(
  wishes: readonly T[],
): T[] {
  return [...wishes].sort(
    (a, b) => b.priority - a.priority || a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

export async function waitingLists(
  db: DbOrTx,
  actor: Actor,
  filter: { referenceId?: string } = {},
  day: Date = toParisDay(),
): Promise<WaitingList[]> {
  authorize(actor, "trainingSession.manage");
  const ctx = { day, newVolunteerMonths: await newVolunteerMonths(db) };
  const visible = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p
    WHERE ${visibleSql(actor, "trainingWish.manage", ctx)} AND p.archived_at IS NULL`;
  const rows = await db.trainingWish.findMany({
    where: {
      status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] },
      personId: { in: visible.map((v) => v.id) },
      ...(filter.referenceId ? { referenceId: filter.referenceId } : {}),
    },
    include: {
      person: { select: { ref: true, firstName: true, lastName: true } },
      reference: { select: { code: true, label: true, sortOrder: true } },
    },
  });
  const groups = new Map<string, WaitingList & { sortOrder: number }>();
  for (const w of rows) {
    const g = groups.get(w.referenceId) ?? {
      referenceId: w.referenceId,
      code: w.reference.code,
      label: w.reference.label,
      sortOrder: w.reference.sortOrder,
      wishes: [],
    };
    g.wishes.push({
      id: w.id,
      personId: w.personId,
      ref: w.person.ref,
      firstName: w.person.firstName,
      lastName: w.person.lastName,
      status: w.status,
      priority: w.priority,
      comment: w.comment,
      createdAt: w.createdAt,
    });
    groups.set(w.referenceId, g);
  }
  return [...groups.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
    .map(({ sortOrder: _s, ...g }) => ({ ...g, wishes: sortWishes(g.wishes) }));
}

export async function addTrainingWish(
  db: Db,
  actor: Actor,
  input: { personId: string; referenceId: string; priority: number; comment: string | null },
  today: Date = toParisDay(),
): Promise<string> {
  const f = (await loadPersonFactsMany(db, [input.personId], today)).get(input.personId);
  if (!f) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "trainingWish.manage", { person: f });
  try {
    return await withAudit(db, auditActor(actor), async (tx, audit) => {
      const row = await tx.trainingWish.create({
        data: { ...input, status: "OPEN", createdById: actor.userId, updatedById: actor.userId },
      });
      audit.created("TrainingWish", row.id, row);
      return row.id;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError(
        "TRAINING_WISH_ALREADY_OPEN",
        "Un souhait est déjà ouvert pour cette formation.",
      );
    }
    throw error;
  }
}

/** The person of a request, as the resource of its removal. */
export async function trainingWishPersonFacts(
  db: DbOrTx,
  wishId: string,
  today: Date = toParisDay(),
): Promise<PersonFacts | null> {
  const wish = await db.trainingWish.findUnique({
    where: { id: wishId },
    select: { personId: true },
  });
  return wish ? loadPersonFacts(db, wish.personId, today) : null;
}

/**
 * « Retirer la demande » (entered by mistake): cancelled, never deleted. A
 * request already cancelled or done is left as it is. Under the lock of the
 * training, so a registration made at the same moment cannot reopen it.
 */
export async function cancelTrainingWish(
  db: Db,
  actor: Actor,
  input: { wishId: string },
  today: Date = toParisDay(),
): Promise<void> {
  const seen = await db.trainingWish.findUnique({
    where: { id: input.wishId },
    select: { personId: true, referenceId: true },
  });
  const facts = seen ? await loadPersonFacts(db, seen.personId, today) : null;
  if (!seen || !facts) throw new DomainError("INVALID_DATA", "Demande introuvable.");
  authorize(actor, "trainingWish.manage", { person: facts });
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockTrainings(tx, [seen.referenceId]);
    await lockPersons(tx, [seen.personId]);
    const before = await tx.trainingWish.findUnique({ where: { id: input.wishId } });
    if (!before || before.status === "CANCELLED" || before.status === "DONE") return;
    // Registered since the page was shown: the request now follows that date.
    const registered = await tx.trainingRecord.count({
      where: {
        personId: before.personId,
        referenceId: before.referenceId,
        result: "REGISTERED",
        cancelledAt: null,
        OR: [{ session: { cancelledAt: null } }, { sessionId: null, date: { not: null } }],
      },
    });
    if (registered > 0) {
      throw new DomainError(
        "INVALID_DATA",
        "Cette personne vient d'être inscrite. Recharge la page.",
      );
    }
    const after = await tx.trainingWish.update({
      where: { id: before.id },
      data: { status: "CANCELLED", updatedById: actor.userId },
    });
    audit.updated("TrainingWish", before.id, before, after);
  });
}

/**
 * « Inscrire à une session » of the old screen (removed with it): the person
 * of the request joins the date, through the same write as a group entry.
 */
export async function scheduleWish(
  db: Db,
  actor: Actor,
  input: { wishId: string; sessionId: string },
  today: Date = toParisDay(),
): Promise<string> {
  authorize(actor, "trainingSession.manage");
  const [wish, session] = await Promise.all([
    db.trainingWish.findUnique({ where: { id: input.wishId } }),
    db.trainingSession.findUnique({ where: { id: input.sessionId } }),
  ]);
  if (!wish || session?.referenceId !== wish.referenceId) {
    throw new DomainError("INVALID_DATA", "Date introuvable pour cette demande.");
  }
  if (session.cancelledAt) throw new DomainError("INVALID_DATA", DATE_CANCELLED);
  if (wish.status !== "OPEN" && wish.status !== "WAITLISTED") {
    throw new DomainError("INVALID_DATA", "Cette demande n'est plus en attente.");
  }
  const entry = {
    referenceId: wish.referenceId,
    date: null,
    result: "REGISTERED" as const,
    personIds: [wish.personId],
    sessionId: session.id,
  };
  // This screen has no place for warnings: they are accepted, and audited.
  const first = await recordTrainingGroup(db, actor, entry, today);
  const saved = first.saved
    ? first
    : await recordTrainingGroup(
        db,
        actor,
        { ...entry, acceptedWarnings: first.warningsKey },
        today,
      );
  const recordId = saved.saved ? saved.recordIds[0] : undefined;
  if (!recordId) throw new DomainError("INVALID_DATA", "La fiche a changé. Recharge la page.");
  return recordId;
}

// ---------------------------------------------------------------------------
// Trouver: a team with up to 3 valid competences (AND)
// ---------------------------------------------------------------------------

export interface FoundPerson {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  states: { code: string; status: QualificationStatus }[];
}

/**
 * The person holds the competence `code` on `day` (valid state): a pass not
 * expired (dated or not), or an active appointment for a function.
 */
function heldSql(code: string, day: Date): Prisma.Sql {
  return Prisma.sql`(
      EXISTS (SELECT 1 FROM training_records t JOIN reference_items r ON r.id = t.reference_id
              WHERE t.person_id = p.id AND r.code = ${code} AND t.result = 'PASSED'::"TrainingResult"
                AND t.cancelled_at IS NULL AND (t.expires_at IS NULL OR t.expires_at >= ${day}::date))
      OR EXISTS (SELECT 1 FROM appointments a JOIN reference_items r ON r.id = a.reference_id
              WHERE a.person_id = p.id AND r.code = ${code} AND a.cancelled_at IS NULL
                AND (a.start_date IS NULL OR a.start_date <= ${day}::date)
                AND (a.end_date IS NULL OR a.end_date >= ${day}::date)))`;
}

/**
 * Present people (ACTIVE, PAUSED: never SUSPENDED) holding every requested
 * competence, and not the `without` one, filtered by the directory visibility **in SQL** before
 * counting. A competence is held when its state is valid (see
 * `qualification.ts`): a pass not expired (dated or not), or an active
 * appointment for a function. The pure state is then computed for display.
 */
export async function findTeam(
  db: DbOrTx,
  actor: Actor,
  input: { codes: string[]; q: string; without?: string | null },
  day: Date = toParisDay(),
): Promise<{ total: number; people: FoundPerson[] }> {
  // The list is filtered by the directory visibility (SQL); the page requires `training.read`.
  if (!canSome(actor, "training.read")) authorize(actor, "training.read");
  const codes = [...new Set(input.codes.map((c) => c.trim()).filter(Boolean))].slice(0, 3);
  const ctx = { day, newVolunteerMonths: await newVolunteerMonths(db) };
  const conditions: Prisma.Sql[] = [
    visibleSql(actor, "person.directory.read", ctx),
    Prisma.sql`p.status IN ('ACTIVE'::"PersonStatus", 'PAUSED'::"PersonStatus")`,
    Prisma.sql`p.archived_at IS NULL`,
  ];
  const trimmed = input.without?.trim() ?? "";
  const without = trimmed === "" ? null : trimmed;
  if (codes.length > 0 || without) {
    // Filtering on competences reveals them: only people whose trainings
    // the actor may read (`training.read`), « with » as well as « without ».
    conditions.push(visibleSql(actor, "training.read", ctx));
  }
  for (const code of codes) conditions.push(heldSql(code, day));
  if (without) conditions.push(Prisma.sql`NOT ${heldSql(without, day)}`);
  for (const term of directoryTerms(input.q)) conditions.push(termSql(term));
  const where = Prisma.join(conditions, " AND ");
  const [count] = await db.$queryRaw<
    { n: bigint }[]
  >`SELECT count(*) AS n FROM persons p WHERE ${where}`;
  const rows = await db.$queryRaw<
    {
      id: string;
      ref: string;
      first_name: string;
      last_name: string;
      phone: string | null;
      email: string | null;
    }[]
  >`SELECT p.id, p.ref, p.first_name, p.last_name, p.phone, p.email FROM persons p WHERE ${where}
    ORDER BY p.last_name, p.first_name LIMIT 200`;
  const { alertDays } = await numericSettings(db);
  const states: Map<string, QualificationStatus> =
    codes.length > 0
      ? await statesOf(
          db,
          rows.map((r) => r.id),
          codes,
          day,
          alertDays,
        )
      : new Map<string, QualificationStatus>();
  return {
    total: Number(count?.n ?? 0),
    people: rows.map((r) => ({
      id: r.id,
      ref: r.ref,
      firstName: r.first_name,
      lastName: r.last_name,
      phone: r.phone,
      email: r.email,
      states: codes.map((code) => ({ code, status: states.get(`${r.id}|${code}`) ?? "NONE" })),
    })),
  };
}

async function statesOf(
  db: DbOrTx,
  personIds: string[],
  codes: string[],
  day: Date,
  alertDays: number,
): Promise<Map<string, QualificationStatus>> {
  const [records, appointments] = await Promise.all([
    db.trainingRecord.findMany({
      where: { personId: { in: personIds }, reference: { code: { in: codes } } },
      select: {
        personId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        reference: { select: { code: true } },
        session: { select: { startDate: true } },
      },
    }),
    db.appointment.findMany({
      where: { personId: { in: personIds }, reference: { code: { in: codes } } },
      select: {
        personId: true,
        startDate: true,
        endDate: true,
        cancelledAt: true,
        reference: { select: { code: true } },
      },
    }),
  ]);
  const out = new Map<string, QualificationStatus>();
  for (const id of personIds) {
    for (const code of codes) {
      const rs = records.filter((r) => r.personId === id && r.reference.code === code);
      const as = appointments.filter((a) => a.personId === id && a.reference.code === code);
      const status =
        as.length > 0
          ? functionState(as, day).status
          : trainingState(
              rs.map((r) => ({ ...r, sessionStart: r.session?.startDate ?? null })),
              day,
              alertDays,
            ).status;
      out.set(`${id}|${code}`, status);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Appointments (functions)
// ---------------------------------------------------------------------------

export type AppointmentResult =
  | { saved: true; id: string; warnings: Warning[] }
  | { saved: false; warnings: Warning[]; warningsKey: string };

/**
 * Appoints a person to a function (`appointment.write`, the policy decides).
 * A minor and a function forbidden to minors: **blocking** refusal. Other
 * checks warn.
 */
export async function createAppointment(
  db: Db,
  actor: Actor,
  input: {
    personId: string;
    referenceId: string;
    startDate: Date;
    authorizedBy: string | null;
    decisionRef: string | null;
    comment: string | null;
    acceptedWarnings?: string | null;
  },
  today: Date = toParisDay(),
): Promise<AppointmentResult> {
  const f = (await loadPersonFactsMany(db, [input.personId], today)).get(input.personId);
  const fn = await loadFunctionFacts(db, input.referenceId);
  if (!f || !fn) throw new DomainError("INVALID_DATA", "Personne ou fonction introuvable.");
  authorize(actor, "appointment.write", { person: f, function: fn });
  const reference = await db.referenceItem.findUniqueOrThrow({ where: { id: input.referenceId } });
  if (reference.kind !== "FUNCTION")
    throw new DomainError("APPOINTMENT_NOT_A_FUNCTION", "Choisis une fonction.");
  const age = (await agesOf(db, [input.personId], today)).get(input.personId) ?? null;
  if (reference.forbiddenForMinors && age !== null && age < 18) {
    throw new DomainError(
      "INVALID_DATA",
      `${reference.code} est interdite aux mineurs : nomination impossible avant 18 ans.`,
    );
  }
  const person = await db.person.findUniqueOrThrow({
    where: { id: input.personId },
    select: { firstName: true, lastName: true, status: true },
  });
  const warnings = appointmentWarnings({
    name: `${person.firstName} ${person.lastName}`,
    status: person.status,
    authorizedBy: input.authorizedBy,
  });
  const key = warningsKey(warnings);
  if (warnings.length > 0 && input.acceptedWarnings !== key)
    return { saved: false, warnings, warningsKey: key };
  const id = await withAudit(db, auditActor(actor), async (tx, audit) => {
    const row = await tx.appointment.create({
      data: {
        personId: input.personId,
        referenceId: input.referenceId,
        startDate: input.startDate,
        authorizedBy: input.authorizedBy,
        decisionRef: input.decisionRef,
        comment: input.comment,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("Appointment", row.id, row);
    if (warnings.length > 0) {
      audit.log({
        action: "CREATE",
        entity: "Appointment",
        entityId: row.id,
        field: "acceptedWarnings",
        newValue: warnings.map((w) => w.message),
      });
    }
    return row.id;
  });
  return { saved: true, id, warnings };
}

async function appointmentResource(db: DbOrTx, appointmentId: string, today: Date) {
  const row = await db.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
  const f = (await loadPersonFactsMany(db, [row.personId], today)).get(row.personId);
  const fn = await loadFunctionFacts(db, row.referenceId);
  if (!f || !fn) throw new DomainError("INVALID_DATA", "Nomination introuvable.");
  return { row, resource: { person: f, function: fn } };
}

export async function endAppointment(
  db: Db,
  actor: Actor,
  input: { appointmentId: string; endDate: Date },
  today: Date = toParisDay(),
): Promise<void> {
  const { row, resource } = await appointmentResource(db, input.appointmentId, today);
  authorize(actor, "appointment.write", resource);
  if (row.startDate && input.endDate.getTime() < row.startDate.getTime()) {
    throw new DomainError("INVALID_DATA", "La date de fin est avant la date de début.");
  }
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const after = await tx.appointment.update({
      where: { id: row.id },
      data: { endDate: input.endDate, updatedById: actor.userId },
    });
    audit.updated("Appointment", row.id, row, after);
  });
}

export async function cancelAppointment(
  db: Db,
  actor: Actor,
  input: { appointmentId: string; reason: string },
  today: Date = toParisDay(),
): Promise<void> {
  const { row, resource } = await appointmentResource(db, input.appointmentId, today);
  authorize(actor, "appointment.write", resource);
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const { count } = await tx.appointment.updateMany({
      where: { id: row.id, cancelledAt: null },
      data: {
        cancelledAt: new Date(),
        cancelledById: actor.userId,
        cancelReason: input.reason,
        updatedById: actor.userId,
      },
    });
    if (count === 0) throw new DomainError("INVALID_DATA", "Cette nomination est déjà annulée.");
    audit.cancelled("Appointment", row.id, input.reason);
  });
}

/** Functions this actor may appoint this person to (select of the Fonctions tab). */
export async function appointableFunctions(
  db: DbOrTx,
  actor: Actor,
  person: PersonFacts,
): Promise<ReferenceOption[]> {
  const all = await referenceOptions(db, { kind: "FUNCTION" });
  return all.filter(
    (f) =>
      can(actor, "appointment.write", {
        person,
        function: { code: f.code, managedBy: f.managedBy },
      }).allowed,
  );
}

export interface EntryPerson {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  status: string;
}

/** People the actor may enter a training for (group entry), directory fields only. */
export async function entryCandidates(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
  limit = 500,
): Promise<{ people: EntryPerson[]; limitReached: boolean }> {
  const ctx = { day, newVolunteerMonths: await newVolunteerMonths(db) };
  const people = await db.$queryRaw<EntryPerson[]>`
    SELECT p.id, p.ref, p.first_name AS "firstName", p.last_name AS "lastName", p.status::text AS status
    FROM persons p
    WHERE ${visibleSql(actor, "training.write", ctx)} AND p.archived_at IS NULL
    ORDER BY p.last_name, p.first_name, p.id
    LIMIT ${limit + 1}`;
  return { people: people.slice(0, limit), limitReached: people.length > limit };
}

/** Policy resource of an existing appointment (its person and its function). */
export async function appointmentResourceOf(
  db: DbOrTx,
  appointmentId: string,
  today: Date = toParisDay(),
): Promise<{ person: PersonFacts; function: { code: string; managedBy: readonly Profile[] } }> {
  return (await appointmentResource(db, appointmentId, today)).resource;
}
