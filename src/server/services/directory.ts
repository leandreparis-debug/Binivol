import { Prisma } from "@/generated/prisma/client";
import type { Perimeter, PersonStatus, ReferenceCategory } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import { SHORTCUTS, type DirectoryQuery, type Shortcut } from "@/lib/directoryFilters";
import { DEFAULT_INDICATORS, type DashboardIndicator } from "@/lib/indicators";
import { NIVOL_PATTERN } from "@/lib/nivol";
import {
  recordProblems,
  registrationDate,
  type AlertRecord,
  type RecordProblem,
} from "../alerts/rules";
import { indicatorSql, loadIndicators } from "../dashboard/indicators";
import type { DbOrTx } from "../db";
import { ASKED_COURSES, heldThrough, KEEPS_ALIVE, SKILL_HELD_BY } from "../qualification";
import { coverableReferences } from "../repositories/referenceRepository";
import { authorize, can, canSome, personPageAccess } from "../policy/can";
import { loadPersonFactsMany } from "../policy/facts";
import type { Actor } from "../policy/types";
import {
  directoryVisibilitySql,
  perimeterSql,
  visibleSql,
  type VisibilityContext,
} from "../policy/visibility";
import { escapeLike, searchTerms } from "../repositories/personRepository";
import { alertSensitiveFacts, minorSql, sensitiveProblemSql } from "../sensitive";
import { numericSettings } from "../settings";
import { courseDueSql, keepsAliveSql, skillsSql } from "../skillSql";
import { canDo } from "../personGlance";
import {
  directorySummary,
  isHeld,
  qualificationsOf,
  type DirectoryTrainingSummary,
  type QualificationState,
} from "../trainingSummary";
import { lastMissionSql, missionSummaries } from "./missionActivity";
import { inTrackSql } from "./trainees";

export {
  directoryQuerySchema,
  hasFilters,
  parseDirectoryQuery,
  type DirectoryQuery,
} from "@/lib/directoryFilters";

/**
 * The directory (`/benevoles`). Visibility is applied **in SQL, before
 * counting and paginating** (`directoryVisibilitySql`): a person the actor may
 * not see never appears, not even in the count. Each page then costs a fixed
 * number of queries, whatever its size (no N+1).
 */

export const DIRECTORY_PAGE_SIZE = 50;
/** Suspended, inactive and left people have their own filter. */
export const DEFAULT_DIRECTORY_STATUSES: readonly PersonStatus[] = ["ACTIVE", "PAUSED"];

/** One line of the directory. Only what the actor may see. */
export interface DirectoryRow {
  id: string;
  ref: string;
  nivol: string | null;
  firstName: string;
  lastName: string;
  usageName: string | null;
  status: PersonStatus;
  email: string | null;
  phone: string | null;
  archived: boolean;
  /** The line links to the person page (full, or reduced to the trainings). */
  canOpen: boolean;
  /** Present only with `training.read` on this person. */
  training: DirectoryTrainingSummary | null;
  /** Every skill held on the day: valid trainings, then functions in progress. */
  skills: string[];
  /** « Peut faire »: codes, as on her page (`canDo`). */
  canDo: string[];
  /** Day of the last confirmed presence; null = no mission. */
  lastMission: Date | null;
  /** Missions done over the last 12 months. */
  missions12: number;
  /** What to settle for this person, the most urgent first. */
  toSettle: SettleItem[];
}

/** A training to renew, or a problem of the record (`recordProblems`). */
export interface SettleItem {
  kind: "EXPIRED" | "EXPIRING" | "DUE" | RecordProblem;
  /** The training; null for a problem of the record. */
  code: string | null;
  expiresAt: Date | null;
  /** Next date she is registered to for this training. */
  plannedOn: Date | null;
}

export interface DirectoryPage {
  rows: DirectoryRow[];
  /** Visible people matching the filters (all pages). */
  total: number;
  nextCursor: string | null;
  alertDays: number;
  /** Totals with the same search and filters, without a shortcut (`tous`) and with each. */
  shortcuts: Record<"tous" | Shortcut, number>;
}

/**
 * For each training passed, the expiry of **the pass that counts** (mirror of
 * `trainingState`: the most recent, dated before undated, then the one valid
 * the longest): « expired » = before `day`, « soon » = within `alertDays` days.
 * Mirror of `heldState` too: a pass that another training makes up for
 * (`SKILL_HELD_BY`) is not to renew, that other one is; nor is a yearly
 * course without the training it keeps alive (`KEEPS_ALIVE`).
 */
export function deadlineSql(kind: "proche" | "expiree", day: Date, alertDays: number): Prisma.Sql {
  const limit = new Date(day.getTime() + alertDays * 86_400_000);
  const range =
    kind === "expiree"
      ? Prisma.sql`d.expiry < ${day}::date`
      : Prisma.sql`d.expiry >= ${day}::date AND d.expiry <= ${limit}::date`;
  const countingPasses = Prisma.sql`
      SELECT DISTINCT ON (tr.reference_id) ri.code, tr.date, tr.expires_at AS expiry
      FROM training_records tr JOIN reference_items ri ON ri.id = tr.reference_id
      WHERE tr.person_id = p.id AND tr.result = 'PASSED'::"TrainingResult"
        AND tr.cancelled_at IS NULL
      ORDER BY tr.reference_id, tr.date DESC NULLS LAST, tr.expires_at DESC NULLS FIRST`;
  const coveredBy = Prisma.sql`(${Prisma.join(
    Object.keys(SKILL_HELD_BY).map(
      (code) => Prisma.sql`(d.code = ${code} AND o.code = ANY(${heldThrough(code)}::text[]))`,
    ),
    " OR ",
  )})`;
  const toKeep = Prisma.join(
    [
      ...Object.keys(KEEPS_ALIVE).map(
        (code) => Prisma.sql`(d.code <> ${code} OR ${keepsAliveSql(code)})`,
      ),
      // Asked every year: to do (`courseDueSql`), never over.
      ...(kind === "expiree" ? ASKED_COURSES : []).map(({ code }) => Prisma.sql`d.code <> ${code}`),
    ],
    " AND ",
  );
  return Prisma.sql`EXISTS (
    SELECT 1 FROM (
      ${countingPasses}
    ) d WHERE ${range} AND ${toKeep} AND NOT EXISTS (
      SELECT 1 FROM (${countingPasses}) o
      WHERE ${coveredBy}
        AND ((o.date IS NOT NULL AND d.date IS NULL)
          OR ((o.date IS NULL) = (d.date IS NULL)
            AND (o.expiry IS NULL OR o.expiry > d.expiry))))
  )`;
}

/** « Fiche à corriger » (mirror of `recordProblems`, `alerts/rules.ts`). */
function recordProblemSql(day: Date): Prisma.Sql {
  const noNivol = Prisma.sql`(p.nivol IS NULL OR p.nivol !~ ${NIVOL_PATTERN.source})`;
  return Prisma.sql`(
    (${noNivol} AND p.status <> 'CANDIDATE'::"PersonStatus")
    OR p.email IS NULL OR p.email = ''
    OR ${sensitiveProblemSql(day)})`;
}

/** A name, usage name, birth name or NIVOL containing `term` (accents and case ignored). */
export function termSql(term: string): Prisma.Sql {
  const pattern = `%${escapeLike(term)}%`;
  const nivolPattern = `%${escapeLike(term.replace(/\s/g, "").toUpperCase())}%`;
  return Prisma.sql`(
    binivol_normalize(p.last_name) LIKE binivol_normalize(${pattern})
    OR binivol_normalize(p.first_name) LIKE binivol_normalize(${pattern})
    OR binivol_normalize(p.usage_name) LIKE binivol_normalize(${pattern})
    OR binivol_normalize(p.birth_name) LIKE binivol_normalize(${pattern})
    OR coalesce(p.nivol, '') LIKE ${nivolPattern}
  )`;
}

/** A NIVOL typed with spaces (« 000 9900 0002 C ») is one search term. */
export function directoryTerms(q: string): string[] {
  const compact = q.replace(/\s/g, "");
  if (/^\d{6,11}[a-zA-Z]?$/.test(compact)) return [compact];
  return searchTerms(q);
}

export interface DirectoryContext extends VisibilityContext {
  alertDays: number;
  /** The definitions of `DASHBOARD_INDICATORS` (needed with `indicateur` and « Secouristes »). */
  indicators?: readonly DashboardIndicator[];
}

/** The people of a shortcut, among those whose trainings or record the actor may read. */
function shortcutSql(
  actor: Pick<Actor, "profiles">,
  shortcut: Shortcut,
  ctx: DirectoryContext,
): Prisma.Sql {
  const trainings = visibleSql(actor, "training.read", ctx);
  switch (shortcut) {
    case "recycler":
      return Prisma.sql`(${trainings} AND (
        ${deadlineSql("proche", ctx.day, ctx.alertDays)}
        OR ${deadlineSql("expiree", ctx.day, ctx.alertDays)}
        OR ${courseDueSql(ctx.day)}))`;
    case "secouristes": {
      // The definition of Chiffres: the same total.
      const def = [...(ctx.indicators ?? []), ...DEFAULT_INDICATORS].find(
        (i) => i.key === "SECOURISTES",
      );
      return def ? Prisma.sql`(${trainings} AND ${indicatorSql(def, ctx.day)})` : Prisma.sql`FALSE`;
    }
    case "corriger":
      return Prisma.sql`(${visibleSql(actor, "person.full.read", ctx)}
        AND ${recordProblemSql(ctx.day)})`;
    case "stagiaires":
      // The list of « Parcours »: the same total, for the same statuses.
      return Prisma.sql`(${visibleSql(actor, "trainee.manage", ctx)} AND ${inTrackSql(ctx.day)})`;
  }
}

/** WHERE conditions of the directory, visibility first. */
export function directoryConditions(
  actor: Pick<Actor, "profiles">,
  query: DirectoryQuery,
  ctx: DirectoryContext,
): Prisma.Sql[] {
  const statuses = query.statut.length > 0 ? query.statut : DEFAULT_DIRECTORY_STATUSES;
  const conditions = [directoryVisibilitySql(actor, ctx)];
  if (query.archives && query.statut.length === 0) {
    // « Archivé » alone: only archived people, whatever their status (most of them left).
    conditions.push(Prisma.sql`p.archived_at IS NOT NULL`);
  } else {
    conditions.push(Prisma.sql`p.status::text = ANY(${[...statuses]}::text[])`);
    if (!query.archives) conditions.push(Prisma.sql`p.archived_at IS NULL`);
  }
  for (const term of directoryTerms(query.q)) conditions.push(termSql(term));
  if (query.perimetre.length > 0) {
    conditions.push(
      Prisma.sql`(${Prisma.join(
        query.perimetre.map((p: Perimeter) => perimeterSql(p, ctx.day)),
        " OR ",
      )})`,
    );
  }
  const skills = skillsSql(query, ctx.day);
  if (skills.length > 0) {
    // A filter on trainings only applies to people whose trainings the actor
    // may read: « has » or « has not » must reveal nothing about the others.
    conditions.push(visibleSql(actor, "training.read", ctx), ...skills);
  }
  if (query.echeance) conditions.push(deadlineSql(query.echeance, ctx.day, ctx.alertDays));
  if (query.indicateur) {
    const def = ctx.indicators?.find((i) => i.key === query.indicateur);
    // An unknown indicator matches nobody (never « everybody »).
    conditions.push(def ? indicatorSql(def, ctx.day) : Prisma.sql`FALSE`);
  }
  if (query.mineur) conditions.push(minorSql(ctx.day));
  if (query.formateur) conditions.push(Prisma.sql`p.is_trainer IS TRUE`);
  if (query.raccourci) conditions.push(shortcutSql(actor, query.raccourci, ctx));
  return conditions;
}

/**
 * The sort, as columns that never tie: by name, or by last mission (nobody
 * seen first, then the oldest). The cursor compares the same columns.
 */
function orderColumns(query: DirectoryQuery, day: Date): Prisma.Sql {
  const name = Prisma.sql`binivol_normalize(p.last_name), binivol_normalize(p.first_name), p.id`;
  return query.tri === "mission"
    ? Prisma.sql`COALESCE(${lastMissionSql(day)}, '-infinity'::date), ${name}`
    : name;
}

/** The settings a query needs, for its conditions. */
async function directoryContext(db: DbOrTx, day: Date) {
  const [settings, indicators] = await Promise.all([numericSettings(db), loadIndicators(db)]);
  return {
    day,
    newVolunteerMonths: settings.newVolunteerMonths,
    alertDays: settings.alertDays,
    indicators,
  };
}

/** One training line of a person of the page. */
interface PageRecord extends AlertRecord {
  personId: string;
  code: string;
  label: string;
  category: ReferenceCategory;
  sortOrder: number;
}

/** The live lines of the page; the date of a session called off is not a date. */
function pageRecords(db: DbOrTx, ids: string[]): Promise<PageRecord[]> {
  return db.$queryRaw<PageRecord[]>`
    SELECT tr.person_id AS "personId", tr.reference_id AS "referenceId",
      ri.code, ri.label, ri.category::text AS category, ri.sort_order AS "sortOrder",
      tr.result::text AS result, tr.date, tr.expires_at AS "expiresAt",
      tr.cancelled_at AS "cancelledAt", ts.start_date AS "sessionStart"
    FROM training_records tr
    JOIN reference_items ri ON ri.id = tr.reference_id
    LEFT JOIN training_sessions ts ON ts.id = tr.session_id
    WHERE tr.person_id = ANY(${ids}::text[]) AND tr.cancelled_at IS NULL
      AND (tr.result = 'PASSED'::"TrainingResult"
        OR (tr.result = 'REGISTERED'::"TrainingResult" AND ts.cancelled_at IS NULL))
    ORDER BY ri.sort_order, ri.code`;
}

/** Scalar on `persons p`: codes of the functions in progress (mirror of `functionState`). */
const functionsSql = (day: Date) => Prisma.sql`ARRAY(
  SELECT ri.code FROM reference_items ri
  WHERE EXISTS (
    SELECT 1 FROM appointments a
    WHERE a.person_id = p.id AND a.reference_id = ri.id AND a.cancelled_at IS NULL
      AND (a.start_date IS NULL OR a.start_date <= ${day}::date)
      AND (a.end_date IS NULL OR a.end_date >= ${day}::date))
  ORDER BY ri.sort_order, ri.code)`;

/** Same order as the priorities of the alerts. */
const URGENCY: readonly SettleItem["kind"][] = [
  "EXPIRED",
  "NIVOL_MISSING",
  "NIVOL_INVALID",
  "EXPIRING",
  "DUE",
  "NO_PARENTAL_AUTH",
  "NO_EMAIL",
  "NO_BIRTH_DATE",
];

function settleItems(
  qualifications: readonly QualificationState[],
  records: readonly PageRecord[],
  problems: readonly RecordProblem[],
  day: Date,
): SettleItem[] {
  const trainings = qualifications.flatMap((q): SettleItem[] =>
    // Held through another training: that one is to renew.
    !q.via && (q.due || q.deadline === "expired" || q.deadline === "soon")
      ? [
          {
            kind: q.due ? "DUE" : q.deadline === "expired" ? "EXPIRED" : "EXPIRING",
            code: q.code,
            expiresAt: q.expiresAt,
            plannedOn: registrationDate({ records }, q.referenceId, day),
          },
        ]
      : [],
  );
  return [
    ...trainings,
    ...problems.map((kind): SettleItem => ({ kind, code: null, expiresAt: null, plannedOn: null })),
  ].sort(
    (a, b) =>
      URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) ||
      (a.expiresAt?.getTime() ?? 0) - (b.expiresAt?.getTime() ?? 0),
  );
}

type PagePerson = Pick<
  DirectoryRow,
  | "id"
  | "ref"
  | "nivol"
  | "firstName"
  | "lastName"
  | "usageName"
  | "status"
  | "email"
  | "phone"
  | "archived"
> & { functions: string[] };

/**
 * One page of the directory for `actor`. `refs` narrows it to a selection,
 * on top of the visibility and the filters.
 *
 * A fixed number of queries, whatever the page size and the filters.
 */
export async function listDirectory(
  db: DbOrTx,
  actor: Actor,
  query: DirectoryQuery,
  options: { day?: Date; pageSize?: number; refs?: readonly string[] | null } = {},
): Promise<DirectoryPage> {
  if (!canSome(actor, "person.directory.read")) authorize(actor, "person.directory.read");
  const day = options.day ?? toParisDay();
  const pageSize = options.pageSize ?? DIRECTORY_PAGE_SIZE;
  const ctx = await directoryContext(db, day);
  const { alertDays } = ctx;
  const conditions = directoryConditions(actor, { ...query, raccourci: null }, ctx);
  if (options.refs) conditions.push(Prisma.sql`p.ref = ANY(${[...options.refs]}::text[])`);
  const base = Prisma.join(conditions, " AND ");
  const chosen = query.raccourci
    ? Prisma.sql`AND ${shortcutSql(actor, query.raccourci, ctx)}`
    : Prisma.empty;
  const order = orderColumns(query, day);
  const cursor = query.apres
    ? Prisma.sql`AND (${order}) > (SELECT ${order} FROM persons p WHERE p.id = ${query.apres})`
    : Prisma.empty;
  const counted = SHORTCUTS.map(
    (s) =>
      Prisma.sql`count(*) FILTER (WHERE ${shortcutSql(actor, s, ctx)})::int AS ${Prisma.raw(s)}`,
  );

  const [[shortcuts], found] = await Promise.all([
    db.$queryRaw<[DirectoryPage["shortcuts"]]>`
      SELECT count(*)::int AS tous, ${Prisma.join(counted)} FROM persons p WHERE ${base}`,
    db.$queryRaw<PagePerson[]>`
      SELECT p.id, p.ref, p.nivol, p.first_name AS "firstName", p.last_name AS "lastName",
        p.usage_name AS "usageName", p.status::text AS status, p.email, p.phone,
        p.archived_at IS NOT NULL AS archived, ${functionsSql(day)} AS functions
      FROM persons p WHERE ${base} ${chosen} ${cursor}
      ORDER BY ${order}
      LIMIT ${pageSize + 1}`,
  ]);
  const people = found.slice(0, pageSize);
  const ids = people.map((p) => p.id);
  const page = {
    total: shortcuts[query.raccourci ?? "tous"],
    alertDays,
    shortcuts,
  };
  if (ids.length === 0) return { ...page, rows: [], nextCursor: null };

  const [facts, records, coverable, missions, sensitive] = await Promise.all([
    loadPersonFactsMany(db, ids, day, ctx.newVolunteerMonths),
    pageRecords(db, ids),
    coverableReferences(db),
    missionSummaries(db, actor, ids, day),
    alertSensitiveFacts(db, ids, day),
  ]);
  const recordsBy = Map.groupBy(records, (r) => r.personId);

  const rows = people.flatMap(({ functions, ...person }): DirectoryRow[] => {
    const personFacts = facts.get(person.id);
    if (!personFacts) return [];
    const resource = { person: personFacts };
    // Defence in depth: the SQL already filtered, `can()` has the last word.
    if (!can(actor, "person.directory.read", resource).allowed) return [];
    const trainings = can(actor, "training.read", resource).allowed;
    const own = trainings ? (recordsBy.get(person.id) ?? []) : [];
    const qualifications = qualificationsOf(own, day, alertDays, coverable);
    const valid = qualifications.filter(isHeld);
    const problems = can(actor, "person.full.read", resource).allowed
      ? recordProblems({
          ...person,
          age: sensitive.get(person.id)?.age ?? null,
          parentalAuthorization: sensitive.get(person.id)?.parentalAuthorization ?? false,
        })
      : [];
    const mission = missions.get(person.id);
    return [
      {
        ...person,
        canOpen: personPageAccess(actor, personFacts) !== null,
        training: trainings ? directorySummary(qualifications) : null,
        skills: [...valid.map((q) => q.code), ...(trainings ? functions : [])],
        canDo: trainings
          ? canDo(
              valid.filter((q) => !q.via),
              functions.map((code) => ({ code, label: code })),
            ).map((s) => s.code)
          : [],
        lastMission: mission?.last ?? null,
        missions12: mission?.year.missions ?? 0,
        toSettle: settleItems(qualifications, own, problems, day),
      },
    ];
  });
  return { ...page, rows, nextCursor: found.length > pageSize ? (ids.at(-1) ?? null) : null };
}

/** Addresses copied at once, at most. */
const MAX_EMAILS = 500;

/**
 * The e-mails of everybody a query finds, all pages, in the order of the
 * screen; `without` = people without an address.
 */
export async function directoryEmails(
  db: DbOrTx,
  actor: Actor,
  query: DirectoryQuery,
  day: Date = toParisDay(),
): Promise<{ emails: string[]; without: number }> {
  if (!canSome(actor, "person.directory.read")) authorize(actor, "person.directory.read");
  const ctx = await directoryContext(db, day);
  const people = await db.$queryRaw<{ email: string | null }[]>`
    SELECT p.email FROM persons p
    WHERE ${Prisma.join(directoryConditions(actor, query, ctx), " AND ")}
    ORDER BY ${orderColumns(query, day)}`;
  const emails = people.flatMap((p) => (p.email ? [p.email] : []));
  return { emails: emails.slice(0, MAX_EMAILS), without: people.length - emails.length };
}

/** Ids of everybody the query finds, all pages, shortcut included. */
export async function directoryIds(
  db: DbOrTx,
  actor: Actor,
  query: DirectoryQuery,
  day: Date = toParisDay(),
): Promise<string[]> {
  if (!canSome(actor, "person.directory.read")) authorize(actor, "person.directory.read");
  const ctx = await directoryContext(db, day);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM persons p
    WHERE ${Prisma.join(directoryConditions(actor, query, ctx), " AND ")}`;
  return rows.map((r) => r.id);
}

/** True when the actor sees archived people in the directory, from `can()`. */
export function directoryShowsArchived(actor: Pick<Actor, "profiles">): boolean {
  return can(actor, "person.directory.read", {
    person: {
      personId: "",
      status: "ACTIVE",
      perimeters: new Set(),
      inDiamantScope: false,
      archived: true,
    },
  }).allowed;
}
