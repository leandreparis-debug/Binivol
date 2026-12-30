import { Prisma } from "@/generated/prisma/client";
import type { PersonStatus } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { authorize, canSome } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { automationSettings } from "../automationSettings";
import { numericSettings } from "../settings";
import { coreCodesFor } from "../trainees";
import {
  NEED_STATUSES,
  trainingNeeds,
  returnsAfter,
  type NeedDate,
  type NeedLine,
  type NeedTraining,
  type NeedWish,
  type Returns,
  type TrainingNeed,
} from "../trainingNeeds";
import { openTraineeIds, PSE_CODES, pseGate, type TraineeContext } from "./trainees";

/**
 * « À inscrire »: loads what the pure rule (`../trainingNeeds.ts`) needs, one
 * query per table, for the people on whom the actor may manage the requests
 * (filtered in SQL). Reading writes nothing. No birth date, contact or
 * sensitive field is loaded.
 */

export interface NeedGroup {
  referenceId: string;
  code: string;
  label: string;
  people: (TrainingNeed & { ref: string; name: string })[];
}

interface PersonRow {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  usageName: string | null;
  status: PersonStatus;
}

type LoadedTraining = NeedTraining & { records: NeedLine[]; wishes: NeedWish[] };

async function traineeContext(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<TraineeContext> {
  const [{ coreTrainingCodes }, trainees] = await Promise.all([
    automationSettings(db),
    openTraineeIds(db, personIds, day),
  ]);
  return { coreTrainingCodes, trainees };
}

/** What the rule needs of these people, by person then training. */
async function loadTrainings(
  db: DbOrTx,
  where: { personId: { in: string[] }; referenceId?: { in: string[] } },
  references: readonly { id: string; code: string; active: boolean }[],
  day: Date,
  known?: TraineeContext,
): Promise<{ byPerson: Map<string, Map<string, LoadedTraining>>; context: TraineeContext }> {
  const [context, records, wishes] = await Promise.all([
    known ?? traineeContext(db, where.personId.in, day),
    db.trainingRecord.findMany({
      where,
      select: {
        id: true,
        personId: true,
        referenceId: true,
        sessionId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        createdAt: true,
        session: { select: { startDate: true, endDate: true, cancelledAt: true } },
      },
    }),
    db.trainingWish.findMany({
      where: { ...where, status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] } },
      select: {
        id: true,
        personId: true,
        referenceId: true,
        status: true,
        priority: true,
        comment: true,
        createdAt: true,
      },
    }),
  ]);
  const active = new Map(references.map((r) => [r.id, r.active]));
  const byPerson = new Map<string, Map<string, LoadedTraining>>();
  const bucket = (row: { personId: string; referenceId: string }): LoadedTraining => {
    const trainings = byPerson.get(row.personId) ?? new Map<string, LoadedTraining>();
    byPerson.set(row.personId, trainings);
    const found = trainings.get(row.referenceId) ?? {
      referenceId: row.referenceId,
      referenceActive: active.get(row.referenceId) === true,
      records: [],
      wishes: [],
    };
    trainings.set(row.referenceId, found);
    return found;
  };
  for (const r of records) bucket(r).records.push(r);
  for (const w of wishes) bucket(w).wishes.push(w);
  // The modules of a trainee, those without any line included.
  const codes = coreCodesFor(context.coreTrainingCodes, true);
  const modules = references.filter((r) => codes.includes(r.code));
  for (const personId of where.personId.in.filter((id) => context.trainees.has(id)))
    for (const { id } of modules) bucket({ personId, referenceId: id }).core = true;
  return { byPerson, context };
}

/**
 * For the lines of dates: does the person come back to « À inscrire » after a
 * cancellation, or after a failure (`returnsAfter`)? By id of the line. The
 * caller has checked the right to read these lines.
 */
export async function loadReturns(
  db: DbOrTx,
  lines: readonly ReturnLine[],
  day: Date,
): Promise<Map<string, Returns>> {
  if (lines.length === 0) return new Map();
  const personId = { in: [...new Set(lines.map((l) => l.personId))] };
  const referenceId = { in: [...new Set(lines.map((l) => l.referenceId))] };
  const [{ alertDays }, persons, references] = await Promise.all([
    numericSettings(db),
    db.person.findMany({
      where: { id: personId, archivedAt: null },
      select: { id: true, status: true },
    }),
    db.referenceItem.findMany({
      where: { id: referenceId },
      select: { id: true, code: true, active: true },
    }),
  ]);
  return returnsOf(db, lines, { alertDays, persons, references }, day);
}

export interface ReturnLine {
  id: string;
  personId: string;
  referenceId: string;
  date: NeedDate;
}

/** Same as `loadReturns`, for a caller that has already read the people and the trainings. */
export async function returnsOf(
  db: DbOrTx,
  lines: readonly ReturnLine[],
  known: {
    alertDays: number;
    /** Not archived. */
    persons: readonly { id: string; status: PersonStatus }[];
    references: readonly { id: string; code: string; active: boolean }[];
  },
  day: Date,
): Promise<Map<string, Returns>> {
  if (lines.length === 0) return new Map();
  const { alertDays, persons, references } = known;
  const { byPerson: trainings } = await loadTrainings(
    db,
    {
      personId: { in: [...new Set(lines.map((l) => l.personId))] },
      referenceId: { in: [...new Set(lines.map((l) => l.referenceId))] },
    },
    references,
    day,
  );
  const personOf = new Map(persons.map((p) => [p.id, p]));
  return new Map(
    lines.map((line) => {
      const person = personOf.get(line.personId);
      const training = trainings.get(line.personId)?.get(line.referenceId);
      return [
        line.id,
        // An archived person is in no list.
        person && training
          ? returnsAfter(person, training, line, { day, alertDays })
          : { comesBack: false, comesBackAfterMiss: false },
      ];
    }),
  );
}

/**
 * Trainings in the order of the reference list, people in the order of the
 * rule. `personIds`: these people only (a person page), about whom `known` was
 * read already.
 */
export async function loadTrainingNeeds(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
  personIds?: readonly string[],
  known?: TraineeContext,
): Promise<NeedGroup[]> {
  if (!canSome(actor, "trainingWish.manage")) authorize(actor, "trainingWish.manage");
  const { alertDays, newVolunteerMonths } = await numericSettings(db);
  const only = personIds ? Prisma.sql`AND p.id = ANY(${[...personIds]}::text[])` : Prisma.empty;
  const persons = await db.$queryRaw<PersonRow[]>`
    SELECT p.id, p.ref, p.first_name AS "firstName", p.last_name AS "lastName",
      p.usage_name AS "usageName",
      p.status::text AS status
    FROM persons p
    WHERE ${visibleSql(actor, "trainingWish.manage", { day, newVolunteerMonths })}
      AND p.archived_at IS NULL AND p.status::text = ANY(${[...NEED_STATUSES]}::text[]) ${only}
    ORDER BY binivol_normalize(COALESCE(p.usage_name, p.last_name)),
      binivol_normalize(p.first_name), p.ref`;
  if (persons.length === 0) return [];
  const references = await db.referenceItem.findMany({
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    select: { id: true, code: true, label: true, active: true },
  });
  const { byPerson, context } = await loadTrainings(
    db,
    { personId: { in: persons.map((p) => p.id) } },
    references,
    day,
    known,
  );
  const trainees = persons.map((p) => p.id).filter((id) => context.trainees.has(id));

  // Who may be registered for the PSE: asked once, for those it concerns.
  const pse = references.filter((r) => PSE_CODES.includes(r.code));
  const pseOf = (personId: string) => pse.flatMap((r) => byPerson.get(personId)?.get(r.id) ?? []);
  const concerned = persons
    .map((p) => p.id)
    .filter((id) => context.trainees.has(id) || pseOf(id).length > 0);
  const blocked = new Map(
    (await pseGate(db, concerned, day, context)).map((b) => [b.personId, b.missing]),
  );
  const target = pse.find((r) => r.code === "PSE" && r.active);
  for (const personId of trainees) {
    const own = pseOf(personId);
    const live = own.flatMap((t) => t.records).filter((r) => r.cancelledAt === null);
    const registered = live.some(
      (r) =>
        r.result === "REGISTERED" &&
        !r.session?.cancelledAt &&
        (r.session?.startDate ?? r.date) !== null,
    );
    if (blocked.has(personId) || registered) continue;
    // One line: on the PSE she asked for or already has a line for, if any.
    const known =
      own.find((t) => t.referenceActive && t.wishes.length > 0) ??
      own.find((t) => t.referenceActive && t.records.some((r) => r.cancelledAt === null));
    if (known) known.pseReady = true;
    else if (target) {
      const mine = byPerson.get(personId) ?? new Map<string, LoadedTraining>();
      byPerson.set(personId, mine);
      mine.set(target.id, {
        ...(mine.get(target.id) ?? {
          referenceId: target.id,
          referenceActive: true,
          records: [],
          wishes: [],
        }),
        pseReady: true,
      });
    }
  }

  const needs = trainingNeeds(
    persons.map((p) => ({
      id: p.id,
      status: p.status,
      trainings: [...(byPerson.get(p.id)?.values() ?? [])],
    })),
    { day, alertDays },
  );
  const personOf = new Map(persons.map((p) => [p.id, p]));
  const pseIds = new Set(pse.map((r) => r.id));
  const people = new Map<string, NeedGroup["people"]>();
  for (const need of needs) {
    const p = personOf.get(need.personId);
    if (!p) continue;
    const list = people.get(need.referenceId) ?? [];
    const missing = pseIds.has(need.referenceId) ? blocked.get(p.id) : undefined;
    list.push({
      ...need,
      ...(missing && { blocked: missing }),
      ref: p.ref,
      name: `${p.firstName} ${p.usageName ?? p.lastName}`,
    });
    people.set(need.referenceId, list);
  }
  return references.flatMap((r) => {
    const list = people.get(r.id);
    return list ? [{ referenceId: r.id, code: r.code, label: r.label, people: list }] : [];
  });
}
