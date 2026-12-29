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
  type NeedRecord,
  type NeedTraining,
  type NeedWish,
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
  status: PersonStatus;
}

/** Trainings in the order of the reference list, people in the order of the rule. */
export async function loadTrainingNeeds(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<NeedGroup[]> {
  if (!canSome(actor, "trainingWish.manage")) authorize(actor, "trainingWish.manage");
  const { alertDays, newVolunteerMonths } = await numericSettings(db);
  const persons = await db.$queryRaw<PersonRow[]>`
    SELECT p.id, p.ref, p.first_name AS "firstName", p.last_name AS "lastName",
      p.status::text AS status
    FROM persons p
    WHERE ${visibleSql(actor, "trainingWish.manage", { day, newVolunteerMonths })}
      AND p.archived_at IS NULL AND p.status::text = ANY(${[...NEED_STATUSES]}::text[])
    ORDER BY p.last_name, p.first_name, p.ref`;
  if (persons.length === 0) return [];
  const personId = { in: persons.map((p) => p.id) };
  const [references, records, wishes] = await Promise.all([
    db.referenceItem.findMany({
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      select: { id: true, code: true, label: true, active: true },
    }),
    db.trainingRecord.findMany({
      where: { personId },
      select: {
        personId: true,
        referenceId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        createdAt: true,
        session: { select: { startDate: true, endDate: true, cancelledAt: true } },
      },
    }),
    db.trainingWish.findMany({
      where: { personId, status: { in: ["OPEN", "WAITLISTED", "SCHEDULED"] } },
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
  type Bucket = NeedTraining & { records: NeedRecord[]; wishes: NeedWish[] };
  const byPerson = new Map<string, Map<string, Bucket>>();
  const bucket = (row: { personId: string; referenceId: string }): Bucket => {
    const trainings = byPerson.get(row.personId) ?? new Map<string, Bucket>();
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
    list.push({ ...need, ref: p.ref, name: `${p.firstName} ${p.lastName}` });
    people.set(need.referenceId, list);
  }
  return references.flatMap((r) => {
    const list = people.get(r.id);
    return list ? [{ referenceId: r.id, code: r.code, label: r.label, people: list }] : [];
  });
}
