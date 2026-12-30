import { Prisma } from "@/generated/prisma/client";
import { toParisDay } from "@/lib/dates";
import { classifyDeadline } from "@/lib/deadlines";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { loadAlertPeople } from "../alerts/load";
import { registrationDate, statesOf, type AlertPerson } from "../alerts/rules";
import type { DbOrTx } from "../db";
import { authorize, canSome } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { functionState, isValidState, type HeldState } from "../qualification";
import { numericSettings } from "../settings";
import { directoryConditions } from "./directory";

/**
 * « Compétences », by skill: who can do what, among the people of the default
 * directory (present, not suspended). « Can do it » = VALID or EXPIRING, the
 * same people as `?avec=` in the directory (`heldSql`), tested on every code.
 */

/** The most urgent first: the order of the people of a skill. */
const SKILL_STATES = ["EXPIRED", "EXPIRING", "PLANNED", "PENDING", "VALID"] as const;
export type SkillState = (typeof SKILL_STATES)[number];

/** Numbers of people, each counted once: `valid + expiring` can do it. */
export interface SkillRow {
  code: string;
  label: string;
  kind: "TRAINING" | "FUNCTION";
  valid: number;
  expiring: number;
  expired: number;
  /** Not held, with a date taken. */
  planned: number;
}

export interface SkillPerson {
  ref: string;
  name: string;
  phone: string | null;
  email: string | null;
  state: SkillState;
  /**
   * Last valid day (EXPIRED, EXPIRING, VALID), the date taken (PLANNED), the
   * past date (PENDING), or the first day of a function. Null when unknown.
   */
  date: Date | null;
}

interface PersonSkill {
  state: SkillState;
  date: Date | null;
}

/** The day of the latest line still waiting for its result. */
function pendingDate(person: AlertPerson, referenceId: string, day: Date): Date | null {
  const days = person.records
    .filter(
      (r) =>
        r.referenceId === referenceId && (r.result === "REGISTERED" || r.result === "TO_CONFIRM"),
    )
    .map((r) => r.sessionStart ?? r.date)
    .filter((d): d is Date => d !== null && d < day)
    .sort((a, b) => b.getTime() - a.getTime());
  return days[0] ?? null;
}

function trainingSkill(
  person: AlertPerson,
  referenceId: string,
  training: HeldState,
  day: Date,
  alertDays: number,
): PersonSkill | null {
  if (isValidState(training.status)) {
    const soon = classifyDeadline(training.expiresAt, day, alertDays) === "soon";
    return { state: soon ? "EXPIRING" : "VALID", date: training.expiresAt };
  }
  switch (training.status) {
    case "EXPIRED":
    case "DUE":
      // Never done, a yearly course to do is not one that is over: nothing to show here.
      if (training.status === "DUE" && !training.expiresAt) return null;
      return { state: "EXPIRED", date: training.expiresAt };
    case "TO_CONFIRM":
      return { state: "PENDING", date: pendingDate(person, referenceId, day) };
    case "REGISTERED": {
      const date = registrationDate(person, referenceId, day);
      return date || !training.pendingResult
        ? { state: "PLANNED", date }
        : { state: "PENDING", date: pendingDate(person, referenceId, day) };
    }
    default:
      return null;
  }
}

/** Every item of the reference list the person has something on, or holds through another, by id. */
function personSkills(
  person: AlertPerson,
  day: Date,
  alertDays: number,
  items: readonly { id: string; code: string }[],
): Map<string, PersonSkill> {
  const skills = new Map<string, PersonSkill>();
  const idOf = new Map(items.map((i) => [i.code, i.id]));
  for (const [id, training] of statesOf(person, day, alertDays, items)) {
    // The date taken or waited for may be one of the training it is held through.
    const lines = idOf.get(training.via ?? "") ?? id;
    const skill = trainingSkill(person, lines, training, day, alertDays);
    if (skill) skills.set(id, skill);
  }
  for (const [id, appointments] of Map.groupBy(person.appointments, (a) => a.referenceId)) {
    const { status, since } = functionState(
      appointments.map((a) => ({ ...a, cancelledAt: null })),
      day,
    );
    if (isValidState(status)) skills.set(id, { state: "VALID", date: since });
  }
  return skills;
}

/**
 * One row per active training or function somebody has something on, and the
 * people of the skill `code` (nobody when there is no such row).
 *
 * A fixed number of queries, whatever the number of people and skills.
 */
export async function skillsView(
  db: DbOrTx,
  actor: Actor,
  code: string | null,
  day: Date = toParisDay(),
): Promise<{ skills: SkillRow[]; people: SkillPerson[] }> {
  if (!canSome(actor, "training.read")) authorize(actor, "training.read");
  const { newVolunteerMonths, alertDays } = await numericSettings(db);
  const ctx = { day, newVolunteerMonths, alertDays };
  const conditions = [
    ...directoryConditions(actor, parseDirectoryQuery({}), ctx),
    visibleSql(actor, "training.read", ctx),
  ];
  const [found, items] = await Promise.all([
    db.$queryRaw<{ id: string; name: string; phone: string | null }[]>`
      SELECT p.id, p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS name, p.phone
      FROM persons p WHERE ${Prisma.join(conditions, " AND ")}
      ORDER BY binivol_normalize(p.last_name), binivol_normalize(p.first_name), p.id`,
    // The inactive ones too: a skill may be held through one of them, as in `heldSql`.
    db.referenceItem.findMany({
      orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
      select: { id: true, code: true, label: true, kind: true, active: true },
    }),
  ]);
  const { people } = await loadAlertPeople(
    db,
    found.map((p) => p.id),
    day,
  );
  const byId = new Map(
    people.map((p) => [p.id, { ...p, skills: personSkills(p, day, alertDays, items) }]),
  );

  const skills: SkillRow[] = [];
  let chosen: SkillPerson[] = [];
  for (const item of items) {
    if (!item.active) continue;
    const having = found.flatMap(({ id, name, phone }): SkillPerson[] => {
      const person = byId.get(id);
      const skill = person?.skills.get(item.id);
      return person && skill
        ? [{ ref: person.ref, name, phone, email: person.email, ...skill }]
        : [];
    });
    if (having.length === 0) continue;
    const count = (state: SkillState) => having.filter((p) => p.state === state).length;
    skills.push({
      code: item.code,
      label: item.label,
      kind: item.kind,
      valid: count("VALID"),
      expiring: count("EXPIRING"),
      expired: count("EXPIRED"),
      planned: count("PLANNED"),
    });
    if (item.code === code) {
      chosen = having.sort((a, b) => SKILL_STATES.indexOf(a.state) - SKILL_STATES.indexOf(b.state));
    }
  }
  return { skills, people: chosen };
}
