import { Prisma } from "@/generated/prisma/client";
import type { PersonStatus } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { authorize, canSome } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { numericSettings } from "../settings";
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

/** What the rule needs of these people, by person then training. */
async function loadTrainings(
  db: DbOrTx,
  where: { personId: { in: string[] }; referenceId?: { in: string[] } },
  references: readonly { id: string; active: boolean }[],
): Promise<Map<string, Map<string, LoadedTraining>>> {
  const [records, wishes] = await Promise.all([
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
  return byPerson;
}

/**
 * For the lines of dates: does the person come back to « À inscrire » after a
 * cancellation, or after a failure (`returnsAfter`)? By id of the line. The
 * caller has checked the right to read these lines.
 */
export async function loadReturns(
  db: DbOrTx,
  lines: readonly { id: string; personId: string; referenceId: string; date: NeedDate }[],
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
      select: { id: true, active: true },
    }),
  ]);
  const trainings = await loadTrainings(db, { personId, referenceId }, references);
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
 * rule. `personIds`: these people only (a person page).
 */
export async function loadTrainingNeeds(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
  personIds?: readonly string[],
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
    ORDER BY p.last_name, p.first_name, p.ref`;
  if (persons.length === 0) return [];
  const references = await db.referenceItem.findMany({
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    select: { id: true, code: true, label: true, active: true },
  });
  const byPerson = await loadTrainings(
    db,
    { personId: { in: persons.map((p) => p.id) } },
    references,
  );

  const needs = trainingNeeds(
    persons.map((p) => ({
      id: p.id,
      status: p.status,
      trainings: [...(byPerson.get(p.id)?.values() ?? [])],
    })),
    { day, alertDays },
  );
  const personOf = new Map(persons.map((p) => [p.id, p]));
  const people = new Map<string, NeedGroup["people"]>();
  for (const need of needs) {
    const p = personOf.get(need.personId);
    if (!p) continue;
    const list = people.get(need.referenceId) ?? [];
    list.push({ ...need, ref: p.ref, name: `${p.firstName} ${p.usageName ?? p.lastName}` });
    people.set(need.referenceId, list);
  }
  return references.flatMap((r) => {
    const list = people.get(r.id);
    return list ? [{ referenceId: r.id, code: r.code, label: r.label, people: list }] : [];
  });
}
