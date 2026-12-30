import type {
  FollowUpKind,
  LanguageLevel,
  ReferenceCategory,
  SkillLevel,
  TrainingResult,
  TrainingWishStatus,
} from "@/generated/prisma/enums";
import { classifyDeadline, type DeadlineClass } from "@/lib/deadlines";
import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { isAppointmentActive } from "../perimeter";
import { authorize, can, personPageAccess } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import {
  personFullSelect,
  personReducedSelect,
  toFullView,
  toReducedView,
  type FullView,
  type ReducedView,
} from "../projections/person";
import { agesOf } from "../sensitive";
import { accountName } from "./personNote";
import { numericSettings } from "../settings";
import { coverableReferences } from "../repositories/referenceRepository";
import { heldThrough, lacksKept } from "../qualification";
import { deadlineCounts, qualificationsOf, type QualificationState } from "../trainingSummary";
import { NEED_STATUSES, returnsAfter, trainingNeeds } from "../trainingNeeds";

/**
 * Read side of the person page (`/benevoles/[ref]`). Every function checks
 * the policy itself and returns projected, serialisable views — never a raw
 * Prisma row, never a sensitive field (those go through `sensitive.ts`).
 */

export type PersonLookup =
  | { status: "notFound" }
  | { status: "forbidden"; reason: string }
  | { status: "ok"; personId: string; facts: PersonFacts; access: "full" | "trainings" };

/**
 * Finds a person by readable number for the person page:
 * - unknown ref, **or a person the actor may not even see in the directory**
 *   (a candidate for ACTION, an archived person…) → `notFound`, so the page
 *   never reveals that she exists;
 * - visible in the directory but neither `person.full.read` nor `training.read`
 *   → `forbidden`;
 * - `access` says whether the page is full or reduced to the trainings.
 */
export async function lookupPerson(db: DbOrTx, actor: Actor, ref: string): Promise<PersonLookup> {
  const normalized = ref.trim().toUpperCase();
  if (!/^P-\d{5,}$/.test(normalized)) return { status: "notFound" };
  const row = await db.person.findUnique({ where: { ref: normalized }, select: { id: true } });
  if (!row) return { status: "notFound" };
  const facts = await loadPersonFacts(db, row.id);
  if (!facts) return { status: "notFound" };
  if (!can(actor, "person.directory.read", { person: facts }).allowed)
    return { status: "notFound" };
  const access = personPageAccess(actor, facts);
  if (!access) {
    return {
      status: "forbidden",
      reason: can(actor, "person.full.read", { person: facts }).reason,
    };
  }
  return { status: "ok", personId: row.id, facts, access };
}

/** What the actor may do on this person (buttons, tabs). From `can()` only. */
export interface PersonPermissions {
  update: boolean;
  changeStatus: boolean;
  /** « Retour d'un ancien » (LEFT → ACTIVE). */
  returnFormer: boolean;
  correctNivol: boolean;
  /** Export of all the data (GDPR). */
  gdprExport: boolean;
  readSensitive: boolean;
  readTrainings: boolean;
  readAppointments: boolean;
  readFollowUp: boolean;
  readDocuments: boolean;
  uploadDocuments: boolean;
  readCandidacy: boolean;
}

export function permissionsOn(actor: Actor, facts: PersonFacts): PersonPermissions {
  const on = (action: Parameters<typeof can>[1]) => can(actor, action, { person: facts }).allowed;
  return {
    update: on("person.update"),
    changeStatus: on("person.status.change"),
    returnFormer: on("person.return"),
    correctNivol: on("person.nivol.correct"),
    gdprExport: on("person.gdprExport"),
    readSensitive: on("person.sensitive.read"),
    readTrainings: on("training.read"),
    readAppointments: on("appointment.read"),
    readFollowUp: on("followUp.manage"),
    readDocuments: on("document.read"),
    uploadDocuments: on("document.upload"),
    readCandidacy: on("candidacy.manage"),
  };
}

export interface PersonHeader {
  person: FullView;
  legacyImport: boolean;
  /** Planned end of her pause. */
  pauseUntil: Date | null;
  age: number | null;
  minor: boolean;
  permissions: PersonPermissions;
  alertDays: number;
  /** Last change of her note on the page; null: imported, or none. */
  noteChange: { at: Date; by: string | null } | null;
}

/** Header of the person page: full view, age, permissions. */
export async function personHeader(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  day: Date = toParisDay(),
): Promise<PersonHeader> {
  authorize(actor, "person.full.read", { person: facts });
  const [row, ages, settings] = await Promise.all([
    db.person.findUniqueOrThrow({
      where: { id: personId },
      select: {
        ...personFullSelect,
        legacyImport: true,
        pauseUntil: true,
        notesUpdatedAt: true,
        notesUpdatedById: true,
      },
    }),
    agesOf(db, [personId], day),
    numericSettings(db),
  ]);
  const age = ages.get(personId) ?? null;
  return {
    person: toFullView(row),
    legacyImport: row.legacyImport,
    pauseUntil: row.pauseUntil,
    noteChange: row.notesUpdatedAt && {
      at: row.notesUpdatedAt,
      by: await accountName(db, row.notesUpdatedById),
    },
    age,
    minor: age !== null && age < 18,
    permissions: permissionsOn(actor, facts),
    alertDays: settings.alertDays,
  };
}

export interface ReducedHeader {
  person: ReducedView;
  alertDays: number;
}

/**
 * Header of the reduced page (`training.read` only): the directory
 * fields and the trainer flag. No age, no entry date, no action.
 */
export async function personReducedHeader(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
): Promise<ReducedHeader> {
  authorize(actor, "training.read", { person: facts });
  const [row, settings] = await Promise.all([
    db.person.findUniqueOrThrow({ where: { id: personId }, select: personReducedSelect }),
    numericSettings(db),
  ]);
  return {
    person: toReducedView(row),
    alertDays: settings.alertDays,
  };
}

// ---------------------------------------------------------------------------
// Aperçu
// ---------------------------------------------------------------------------

export interface PersonOverview {
  /** `level` is null when nobody declared it, here and in `languages`. */
  skills: { id: string; label: string; level: SkillLevel | null }[];
  languages: { id: string; label: string; level: LanguageLevel | null }[];
  licenses: { id: string; category: string }[];
  annexes: {
    id: string;
    code: string;
    label: string | null;
    validUntil: Date | null;
    deadline: DeadlineClass;
  }[];
  declaredDiplomas: string[];
  wishedActivities: string[];
}

/** The level of a skill or a language, or null when the stored one is only a default. */
export function declaredLevel<L>(row: { level: L; levelDeclared: boolean }): L | null {
  return row.levelDeclared ? row.level : null;
}

export async function personOverview(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  alertDays: number,
  day: Date = toParisDay(),
): Promise<PersonOverview> {
  authorize(actor, "person.full.read", { person: facts });
  const live = { personId, archivedAt: null };
  const [skills, languages, licenses, annexes, diplomas, activities] = await Promise.all([
    db.personSkill.findMany({
      where: live,
      orderBy: { label: "asc" },
      select: { id: true, label: true, level: true, levelDeclared: true },
    }),
    db.personLanguage.findMany({
      where: live,
      orderBy: { label: "asc" },
      select: { id: true, label: true, level: true, levelDeclared: true },
    }),
    db.personLicense.findMany({
      where: live,
      orderBy: { category: "asc" },
      select: { id: true, category: true },
    }),
    db.personAnnex.findMany({
      where: live,
      orderBy: { code: "asc" },
      select: { id: true, code: true, label: true, validUntil: true },
    }),
    db.personDeclaredDiploma.findMany({
      where: { personId },
      orderBy: { label: "asc" },
      select: { label: true },
    }),
    db.personWishedActivity.findMany({
      where: { personId },
      orderBy: { label: "asc" },
      select: { label: true },
    }),
  ]);
  return {
    skills: skills.map((s) => ({ id: s.id, label: s.label, level: declaredLevel(s) })),
    languages: languages.map((l) => ({ id: l.id, label: l.label, level: declaredLevel(l) })),
    licenses,
    annexes: annexes.map((a) => ({
      ...a,
      deadline: classifyDeadline(a.validUntil, day, alertDays),
    })),
    declaredDiplomas: diplomas.map((d) => d.label),
    wishedActivities: activities.map((a) => a.label),
  };
}

// ---------------------------------------------------------------------------
// Formations
// ---------------------------------------------------------------------------

export interface TrainingLine {
  id: string;
  ref: string;
  referenceId: string;
  code: string;
  label: string;
  result: TrainingResult;
  date: Date | null;
  /** Last day of its date, otherwise `date`; null when no day is known. */
  lastDay: Date | null;
  /** Live and still without a result (registered, or to confirm): « Valider ». */
  pending: boolean;
  /** Pending, and a failure or an absence would list the person in « À inscrire ». */
  comesBackAfterMiss: boolean;
  expiresAt: Date | null;
  /** Deadline of this record when it is PASSED and not cancelled. */
  deadline: DeadlineClass | null;
  place: string | null;
  cancelled: boolean;
  /** Its date was cancelled: the line no longer waits for a day nor a result. */
  dateCancelledAt: Date | null;
}

export interface PersonTrainings {
  groups: { category: ReferenceCategory; lines: TrainingLine[] }[];
  qualifications: QualificationState[];
  counts: Record<DeadlineClass, number>;
  wishes: {
    id: string;
    code: string;
    label: string;
    status: TrainingWishStatus;
    comment: string | null;
    /** She has it already, nothing planned nor to renew: the request can be withdrawn here too. */
    alreadyHeld: boolean;
  }[];
}

const CATEGORY_ORDER: ReferenceCategory[] = [
  "TRONC_COMMUN",
  "FORMATION_IS",
  "SECOURS",
  "FORMATION_GP",
  "AUTRE",
];

export async function personTrainings(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  alertDays: number,
  day: Date = toParisDay(),
): Promise<PersonTrainings> {
  authorize(actor, "training.read", { person: facts });
  const [records, wishes, coverable] = await Promise.all([
    db.trainingRecord.findMany({
      where: { personId },
      orderBy: [{ date: { sort: "desc", nulls: "last" } }, { ref: "desc" }],
      select: {
        id: true,
        ref: true,
        sessionId: true,
        referenceId: true,
        result: true,
        date: true,
        expiresAt: true,
        place: true,
        cancelledAt: true,
        createdAt: true,
        session: { select: { startDate: true, endDate: true, cancelledAt: true } },
        reference: {
          select: { code: true, label: true, category: true, sortOrder: true, active: true },
        },
      },
    }),
    db.trainingWish.findMany({
      where: { personId, status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] } },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        status: true,
        referenceId: true,
        priority: true,
        createdAt: true,
        comment: true,
        reference: { select: { code: true, label: true } },
      },
    }),
    coverableReferences(db),
  ]);
  const qualifications = qualificationsOf(
    records.map((r) => ({ ...r, ...r.reference })),
    day,
    alertDays,
    coverable,
  );
  /** Her lines of the trainings that `code` is held through. */
  const coversOf = (code: string) =>
    heldThrough(code).flatMap((other) => {
      const own = records.filter((r) => r.reference.code === other);
      return own[0] ? [{ code: other, active: own[0].reference.active, records: own }] : [];
    });
  const withoutBase = (code: string) =>
    lacksKept(code, (c) => records.filter((r) => r.reference.code === c));
  // Without a day, the screen asks for it: a recent one is assumed here.
  const comesBackAfterMiss = (line: (typeof records)[number]) =>
    !facts.archived &&
    returnsAfter(
      { id: personId, status: facts.status },
      {
        referenceId: line.referenceId,
        referenceActive: line.reference.active,
        records: records.filter((r) => r.referenceId === line.referenceId),
        wishes: wishes.filter((w) => w.referenceId === line.referenceId),
        covers: coversOf(line.reference.code),
        withoutBase: withoutBase(line.reference.code),
      },
      {
        id: line.id,
        date: line.session
          ? { sessionId: line.sessionId, ...line.session }
          : { sessionId: null, startDate: line.date ?? day, endDate: null, cancelledAt: null },
      },
      { day, alertDays },
    ).comesBackAfterMiss;
  // Read from the rule of « À inscrire ». Somebody suspended or gone is in no list: as if active.
  const alreadyHeld = (wish: (typeof wishes)[number]) =>
    trainingNeeds(
      [
        {
          id: personId,
          status: NEED_STATUSES.includes(facts.status) ? facts.status : "ACTIVE",
          trainings: [
            {
              referenceId: wish.referenceId,
              referenceActive: true,
              records: records.filter((r) => r.referenceId === wish.referenceId),
              wishes: [wish],
              covers: coversOf(wish.reference.code),
              withoutBase: withoutBase(wish.reference.code),
            },
          ],
        },
      ],
      { day, alertDays },
    ).some((need) => need.reasons.some((r) => r.kind === "WISH" && r.stillValid));
  const groups = CATEGORY_ORDER.flatMap((category) => {
    const lines = records
      .filter((r) => r.reference.category === category)
      .map((r) => {
        const pending =
          r.cancelledAt === null && (r.result === "REGISTERED" || r.result === "TO_CONFIRM");
        return {
          id: r.id,
          ref: r.ref,
          referenceId: r.referenceId,
          code: r.reference.code,
          label: r.reference.label,
          result: r.result,
          // Registered on a date: its first day, whatever the line says.
          date:
            r.result === "REGISTERED" || r.result === "TO_CONFIRM"
              ? (r.session?.startDate ?? r.date)
              : r.date,
          lastDay: r.session ? (r.session.endDate ?? r.session.startDate) : r.date,
          pending,
          comesBackAfterMiss: pending && comesBackAfterMiss(r),
          expiresAt: r.expiresAt,
          deadline:
            r.result === "PASSED" && r.cancelledAt === null && !withoutBase(r.reference.code)
              ? classifyDeadline(r.expiresAt, day, alertDays)
              : null,
          place: r.place,
          cancelled: r.cancelledAt !== null,
          dateCancelledAt: r.session?.cancelledAt ?? null,
        };
      });
    return lines.length > 0 ? [{ category, lines }] : [];
  });
  return {
    groups,
    qualifications,
    counts: deadlineCounts(qualifications),
    wishes: wishes.map((w) => ({
      id: w.id,
      code: w.reference.code,
      label: w.reference.label,
      status: w.status,
      comment: w.comment,
      alreadyHeld: alreadyHeld(w),
    })),
  };
}

// ---------------------------------------------------------------------------
// Fonctions
// ---------------------------------------------------------------------------

export interface AppointmentLine {
  id: string;
  ref: string;
  code: string;
  label: string;
  startDate: Date | null;
  endDate: Date | null;
  authorizedBy: string | null;
  decisionRef: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

export interface PersonAppointments {
  active: AppointmentLine[];
  past: AppointmentLine[];
  cancelled: AppointmentLine[];
}

export async function personAppointments(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  day: Date = toParisDay(),
): Promise<PersonAppointments> {
  authorize(actor, "appointment.read", { person: facts });
  const rows = await db.appointment.findMany({
    where: { personId },
    orderBy: [{ startDate: { sort: "desc", nulls: "last" } }, { ref: "desc" }],
    select: {
      id: true,
      ref: true,
      startDate: true,
      endDate: true,
      authorizedBy: true,
      decisionRef: true,
      cancelledAt: true,
      cancelReason: true,
      reference: { select: { code: true, label: true } },
    },
  });
  const result: PersonAppointments = { active: [], past: [], cancelled: [] };
  for (const row of rows) {
    const line: AppointmentLine = {
      id: row.id,
      ref: row.ref,
      code: row.reference.code,
      label: row.reference.label,
      startDate: row.startDate,
      endDate: row.endDate,
      authorizedBy: row.authorizedBy,
      decisionRef: row.decisionRef,
      cancelledAt: row.cancelledAt,
      cancelReason: row.cancelReason,
    };
    if (row.cancelledAt) result.cancelled.push(line);
    else if (isAppointmentActive({ ...row, perimeters: [] }, day)) result.active.push(line);
    else result.past.push(line);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Suivi
// ---------------------------------------------------------------------------

export interface PersonFollowUp {
  followUps: {
    id: string;
    kind: FollowUpKind;
    scheduledAt: Date | null;
    doneAt: Date | null;
    conductedBy: string | null;
    summary: string | null;
    nextDate: Date | null;
    cancelledAt: Date | null;
    cancelReason: string | null;
  }[];
}

export async function personFollowUp(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
): Promise<PersonFollowUp> {
  authorize(actor, "followUp.manage", { person: facts });
  const followUps = await db.followUp.findMany({
    where: { personId },
    orderBy: [{ scheduledAt: { sort: "desc", nulls: "last" } }],
    select: {
      id: true,
      kind: true,
      scheduledAt: true,
      doneAt: true,
      summary: true,
      nextDate: true,
      cancelledAt: true,
      cancelReason: true,
      conductedBy: { select: { name: true } },
    },
  });
  return {
    followUps: followUps.map((f) => ({
      id: f.id,
      kind: f.kind,
      cancelledAt: f.cancelledAt,
      cancelReason: f.cancelReason,
      scheduledAt: f.scheduledAt,
      doneAt: f.doneAt,
      conductedBy: f.conductedBy?.name ?? null,
      summary: f.summary,
      nextDate: f.nextDate,
    })),
  };
}

/** The open follow-up point (the earliest, as `planFollowUp` moves it), or null when none is open. */
export async function openFollowUp(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
): Promise<{ id: string; kind: FollowUpKind; scheduledAt: Date | null } | null> {
  authorize(actor, "followUp.manage", { person: facts });
  return db.followUp.findFirst({
    where: { personId, doneAt: null, cancelledAt: null },
    orderBy: { scheduledAt: { sort: "asc", nulls: "last" } },
    select: { id: true, kind: true, scheduledAt: true },
  });
}
