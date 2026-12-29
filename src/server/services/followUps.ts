import { Prisma } from "@/generated/prisma/client";
import type { FollowUpKind, Profile } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { withAudit } from "../audit";
import type { Db, DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize, canSome } from "../policy/can";
import { topicFunctionSql } from "../policy/concern";
import { loadPersonFactsMany, newVolunteerMonths } from "../policy/facts";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
import {
  followUpBucket,
  MONTH_DAYS,
  mentorshipEndSuggested,
  nextAnniversary,
  type FollowUpBucket,
} from "../statusRules";

/**
 * Follow-ups and mentorships (step 11, docs/suivi.md). The 3-month point is
 * planned at the Gaia closure (step 9); completing a point plans the next
 * annual one. The short report (2 000 characters) is **not sensitive data**
 * but is never shown in a list (ADR-055).
 */

const auditActor = (actor: Actor) => ({ userId: actor.userId, label: actor.name });

export const SUMMARY_MAX = 2000;
const POINT_CHANGED = "Le point a changé. Recharge la page.";

/**
 * One writer at a time on the points of a person. Taken before any row is
 * locked in the transaction, by every writer: otherwise two could deadlock.
 */
export const lockFollowUps = (tx: Tx, personId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`followup:${personId}`}))`;

/**
 * Plans the next point of a person: moves the open one (its kind stays; the
 * earliest when old data holds several), otherwise creates one. `seenDate` is
 * the date of the open point on the screen, null when it showed none: a point
 * changed meanwhile is refused, never overwritten.
 */
export async function planFollowUp(
  db: Db,
  actor: Actor,
  input: { personId: string; date: Date; seenDate: Date | null },
  today: Date = toParisDay(),
): Promise<{ id: string; moved: boolean }> {
  const { personId, date, seenDate } = input;
  const facts = (await loadPersonFactsMany(db, [personId], today)).get(personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "followUp.manage", { person: facts });
  if (date.getTime() < today.getTime()) {
    throw new DomainError("INVALID_DATA", "Choisis une date à partir d'aujourd'hui.");
  }
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockFollowUps(tx, personId);
    const person = await tx.person.findUniqueOrThrow({
      where: { id: personId },
      select: { status: true, archivedAt: true },
    });
    if (person.archivedAt || (person.status !== "ACTIVE" && person.status !== "PAUSED")) {
      throw new DomainError(
        "INVALID_DATA",
        "Un suivi se planifie pour une personne active ou en pause.",
      );
    }
    const open = await tx.followUp.findFirst({
      where: { personId, doneAt: null, cancelledAt: null },
      orderBy: [{ scheduledAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    });
    if ((open?.scheduledAt?.getTime() ?? null) !== (seenDate?.getTime() ?? null)) {
      throw new DomainError("INVALID_DATA", POINT_CHANGED);
    }
    if (open) {
      const after = await tx.followUp.update({
        where: { id: open.id },
        data: { scheduledAt: date, updatedById: actor.userId },
      });
      audit.updated("FollowUp", open.id, open, after);
      return { id: open.id, moved: true };
    }
    const kind: FollowUpKind = "OTHER";
    const created = await tx.followUp.create({
      data: {
        personId,
        kind,
        scheduledAt: date,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("FollowUp", created.id, created);
    return { id: created.id, moved: false };
  });
}

/**
 * Completes a planned point: date, conducted by, short report, next date
 * (by default the next entry anniversary). The next point is planned as an
 * annual one (`nextKind`), unless one is already planned. With `seenDate`, the
 * date of the point on the screen, a point changed meanwhile is refused.
 */
export async function completeFollowUp(
  db: Db,
  actor: Actor,
  input: {
    followUpId: string;
    doneAt: Date;
    conductedById: string | null;
    summary: string | null;
    nextDate: Date | null;
    nextKind?: FollowUpKind;
    seenDate?: Date;
  },
  today: Date = toParisDay(),
): Promise<{ nextFollowUpId: string | null }> {
  const { personId } = await db.followUp.findUniqueOrThrow({
    where: { id: input.followUpId },
    select: { personId: true },
  });
  const facts = (await loadPersonFactsMany(db, [personId], today)).get(personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "followUp.manage", { person: facts });
  if ((input.summary ?? "").length > SUMMARY_MAX) {
    throw new DomainError("INVALID_DATA", "Le compte rendu fait 2 000 caractères au plus.");
  }
  const person = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { entryDate: true },
  });
  const next = input.nextDate ?? nextAnniversary(person.entryDate, input.doneAt);
  if (next.getTime() <= input.doneAt.getTime()) {
    throw new DomainError("INVALID_DATA", "La prochaine date est avant le point.");
  }
  return withAudit(db, auditActor(actor), async (tx, audit) => {
    await lockFollowUps(tx, personId);
    const row = await tx.followUp.findUniqueOrThrow({ where: { id: input.followUpId } });
    const { seenDate } = input;
    if (
      seenDate &&
      (row.cancelledAt || row.doneAt || row.scheduledAt?.getTime() !== seenDate.getTime())
    ) {
      throw new DomainError("INVALID_DATA", POINT_CHANGED);
    }
    if (row.cancelledAt) throw new DomainError("INVALID_DATA", "Ce point de suivi est annulé.");
    const { count } = await tx.followUp.updateMany({
      where: { id: row.id, doneAt: null },
      data: {
        doneAt: input.doneAt,
        conductedById: input.conductedById ?? actor.userId,
        summary: input.summary,
        nextDate: next,
        updatedById: actor.userId,
      },
    });
    if (count === 0) throw new DomainError("INVALID_DATA", "Ce point est déjà complété.");
    const after = await tx.followUp.findUniqueOrThrow({ where: { id: row.id } });
    audit.updated("FollowUp", row.id, row, after);
    const planned = await tx.followUp.count({
      where: { personId, doneAt: null, cancelledAt: null, id: { not: row.id } },
    });
    if (planned > 0) return { nextFollowUpId: null };
    const kind: FollowUpKind = input.nextKind ?? "ANNUAL";
    const created = await tx.followUp.create({
      data: {
        personId,
        kind,
        scheduledAt: next,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
    });
    audit.created("FollowUp", created.id, created);
    return { nextFollowUpId: created.id };
  });
}

export interface BoardFollowUp {
  id: string;
  personId: string;
  ref: string;
  firstName: string;
  lastName: string;
  kind: FollowUpKind;
  scheduledAt: Date;
  bucket: FollowUpBucket;
  usageName: string | null;
  phone: string | null;
  email: string | null;
  /** Who follows her: the owner of her latest candidacy. */
  ownerId: string | null;
  owner: string | null;
  /** Date of her earliest other open point: old data may hold two. */
  otherOpenAt: Date | null;
}

/**
 * Planned points (overdue, this week, this month) of people who are not
 * archived, filtered by the visibility of `followUp.manage` **in SQL**;
 * optionally by responsible (the owner of the person's latest candidacy), or
 * to the people a function follows (`followedBy`).
 */
export async function followUpBoard(
  db: DbOrTx,
  actor: Actor,
  filter: { owner: string; followedBy?: Profile },
  day: Date = toParisDay(),
): Promise<BoardFollowUp[]> {
  if (!canSome(actor, "followUp.manage")) authorize(actor, "followUp.manage");
  const ctx = { day, newVolunteerMonths: await newVolunteerMonths(db) };
  const limit = new Date(day.getTime() + MONTH_DAYS * 86_400_000);
  const ownerId =
    filter.owner === "me" ? actor.userId : filter.owner === "all" ? null : filter.owner;
  const rows = await db.$queryRaw<
    {
      id: string;
      person_id: string;
      ref: string;
      first_name: string;
      last_name: string;
      usage_name: string | null;
      phone: string | null;
      email: string | null;
      kind: FollowUpKind;
      scheduled_at: Date;
      owner_id: string | null;
      owner: string | null;
      other_open_at: Date | null;
    }[]
  >`
    SELECT f.id, f.person_id, p.ref, p.first_name, p.last_name, p.usage_name, p.phone, p.email,
           f.kind, f.scheduled_at, c.owner_id, u.name AS owner,
           (SELECT min(o.scheduled_at) FROM follow_ups o
             WHERE o.person_id = p.id AND o.id <> f.id
               AND o.done_at IS NULL AND o.cancelled_at IS NULL) AS other_open_at
    FROM follow_ups f
    JOIN persons p ON p.id = f.person_id
    LEFT JOIN LATERAL (
      SELECT owner_id FROM candidacies c WHERE c.person_id = p.id ORDER BY c.created_at DESC LIMIT 1
    ) c ON TRUE
    LEFT JOIN users u ON u.id = c.owner_id
    WHERE ${visibleSql(actor, "followUp.manage", ctx)} AND p.archived_at IS NULL
      AND p.status IN ('ACTIVE'::"PersonStatus", 'PAUSED'::"PersonStatus")
      AND f.done_at IS NULL AND f.cancelled_at IS NULL AND f.scheduled_at IS NOT NULL
      AND f.scheduled_at <= ${limit}::date
      ${ownerId ? Prisma.sql`AND c.owner_id = ${ownerId}` : Prisma.empty}
      ${filter.followedBy ? Prisma.sql`AND ${topicFunctionSql("integration", filter.followedBy, ctx)}` : Prisma.empty}
    ORDER BY f.scheduled_at ASC
    LIMIT 300`;
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    ref: r.ref,
    firstName: r.first_name,
    lastName: r.last_name,
    kind: r.kind,
    scheduledAt: r.scheduled_at,
    bucket: followUpBucket(r.scheduled_at, day),
    usageName: r.usage_name,
    phone: r.phone,
    email: r.email,
    ownerId: r.owner_id,
    owner: r.owner,
    otherOpenAt: r.other_open_at,
  }));
}

export interface BoardMentorship {
  id: string;
  menteeId: string;
  menteeRef: string;
  mentee: string;
  mentorRef: string;
  mentor: string;
  startDate: Date;
  lastFollowUpAt: Date | null;
  /** Suggested end after NEW_VOLUNTEER_MONTHS months (never imposed). */
  endSuggested: boolean;
}

/** Ongoing mentorships of mentees who are not archived (`mentorship.manage`). */
export async function mentorshipBoard(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<BoardMentorship[]> {
  if (!canSome(actor, "mentorship.manage")) authorize(actor, "mentorship.manage");
  const ctx = { day, newVolunteerMonths: await newVolunteerMonths(db) };
  const visible = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p
    WHERE ${visibleSql(actor, "mentorship.manage", ctx)} AND p.archived_at IS NULL`;
  const { newVolunteerMonths: months } = await numericSettings(db);
  const rows = await db.mentorship.findMany({
    where: {
      menteeId: { in: visible.map((v) => v.id) },
      startDate: { lte: day },
      OR: [{ endDate: null }, { endDate: { gte: day } }],
    },
    orderBy: { startDate: "asc" },
    include: {
      mentee: {
        select: {
          ref: true,
          firstName: true,
          lastName: true,
          followUps: {
            where: { doneAt: { not: null } },
            orderBy: { doneAt: "desc" },
            take: 1,
            select: { doneAt: true },
          },
        },
      },
      mentor: { select: { ref: true, firstName: true, lastName: true } },
    },
  });
  return rows.map((m) => ({
    id: m.id,
    menteeId: m.menteeId,
    menteeRef: m.mentee.ref,
    mentee: `${m.mentee.firstName} ${m.mentee.lastName}`,
    mentorRef: m.mentor.ref,
    mentor: `${m.mentor.firstName} ${m.mentor.lastName}`,
    startDate: m.startDate,
    lastFollowUpAt: m.mentee.followUps[0]?.doneAt ?? null,
    endSuggested: mentorshipEndSuggested(m.startDate, months, day),
  }));
}

/** Person of a follow-up (resource of the actions). */
export async function followUpPerson(db: DbOrTx, followUpId: string): Promise<string | null> {
  const row = await db.followUp.findUnique({
    where: { id: followUpId },
    select: { personId: true },
  });
  return row?.personId ?? null;
}
