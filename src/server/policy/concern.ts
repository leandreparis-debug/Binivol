import { Prisma } from "@/generated/prisma/client";
import type { MissionType, Perimeter, Profile } from "@/generated/prisma/enums";
import type { DbOrTx } from "../db";
import { trainingConcernsProfile, type AlertTopic } from "./alerts";
import { relevesOf } from "./can";
import { ALL_PROFILES } from "./matrix";
import type { Actor, PersonFacts } from "./types";
import { relevesOfSql, type VisibilityContext } from "./visibility";

/**
 * Whose work it is. Rights are the same for every active account
 * (`matrix.ts`); a function (`Profile`) only decides which alerts, reminders and
 * lines of « Aujourd'hui » reach whom. **Nothing here allows or refuses anything.**
 *
 * One rule holds everywhere: what no active account follows by its functions
 * reaches everybody. Nothing is ever lost.
 *
 * The owner of an open candidacy also follows its integration, whatever her
 * functions: she comes on top of the others and never replaces them.
 */

export interface TopicFunction {
  profile: Profile;
  /** `all`: every person of the topic; `inScope`: the people who relèvent of it. */
  when: "all" | "inScope";
}

/** The functions that follow each topic of alerts (and of reminders). */
export const TOPIC_FUNCTIONS: Record<AlertTopic, readonly TopicFunction[]> = {
  training: [
    { profile: "TOPAZE", when: "all" },
    { profile: "FORMAT", when: "all" },
    { profile: "ACTION", when: "inScope" },
    { profile: "LASER", when: "inScope" },
    { profile: "FORMAT_GP", when: "inScope" },
  ],
  integration: [
    { profile: "TOPAZE", when: "all" },
    { profile: "DIAMANT", when: "inScope" },
  ],
  admin: [{ profile: "TOPAZE", when: "all" }],
  reference: [
    { profile: "TOPAZE", when: "all" },
    { profile: "FORMAT", when: "all" },
  ],
};

/** A subject about a person as a whole (reminder « sans activité »): no alert uses it. */
const PERSON_FUNCTIONS: readonly TopicFunction[] = [
  { profile: "TOPAZE", when: "all" },
  { profile: "ACTION", when: "inScope" },
  { profile: "LASER", when: "inScope" },
  { profile: "FORMAT_GP", when: "inScope" },
  { profile: "DIAMANT", when: "inScope" },
];

export type ConcernTopic = AlertTopic | "person";
/** Topics whose alerts are about a person. */
export type PersonTopic = Exclude<AlertTopic, "reference">;

/** Who confirms the presences of a mission. TOPAZE follows them all. */
export const MISSION_FUNCTIONS: Record<MissionType, readonly Profile[]> = {
  POSTE: ["TOPAZE", "ACTION"],
  RESEAU: ["TOPAZE", "ACTION"],
  URGENCE: ["TOPAZE", "LASER"],
  AUTRE: ["TOPAZE"],
};

const functionsOf = (topic: ConcernTopic) =>
  topic === "person" ? PERSON_FUNCTIONS : TOPIC_FUNCTIONS[topic];

/**
 * `all` is everybody for TOPAZE, archived people and candidates included, and
 * the volunteers for any other function. Mirror: `topicFunctionSql()`.
 */
function follows({ profile, when }: TopicFunction, person: PersonFacts | null): boolean {
  if (when === "inScope") return person !== null && relevesOf(person, profile);
  if (profile === "TOPAZE" || person === null) return true;
  return !person.archived && person.status !== "CANDIDATE";
}

/** The functions concerned by a topic on a person (null: the reference list itself). */
export function concernedBy(topic: ConcernTopic, person: PersonFacts | null): Set<Profile> {
  return new Set(
    functionsOf(topic)
      .filter((f) => follows(f, person))
      .map((f) => f.profile),
  );
}

type Account = Pick<Actor, "userId" | "profiles">;

/** Whether the account owns the open candidacy whose integration it is about. */
const ownsCandidacy = (
  { userId }: Account,
  topic: ConcernTopic | null,
  ownerId: string | null | undefined,
) => topic === "integration" && userId === ownerId;

/**
 * Whether the actor is concerned: she owns the open candidacy (`ownerId`), one
 * of her functions is concerned, or no concerned function is held (`staffed`,
 * from `staffedProfiles()`).
 */
export function concernsActor(
  actor: Account,
  topic: ConcernTopic,
  person: PersonFacts | null,
  staffed: ReadonlySet<Profile>,
  ownerId?: string | null,
): boolean {
  if (ownsCandidacy(actor, topic, ownerId)) return true;
  return heldOrUnheld(actor, [...concernedBy(topic, person)], staffed);
}

/** One of the functions is hers, or no active account holds any of them. */
const heldOrUnheld = (
  actor: Account,
  functions: readonly Profile[],
  staffed: ReadonlySet<Profile>,
) => functions.some((p) => actor.profiles.has(p)) || !functions.some((p) => staffed.has(p));

/** Same rule for the presences of a mission; whoever created it comes on top. */
export function concernsMission(
  actor: Account,
  mission: { type: MissionType; createdById?: string | null },
  staffed: ReadonlySet<Profile>,
): boolean {
  return (
    mission.createdById === actor.userId ||
    heldOrUnheld(actor, MISSION_FUNCTIONS[mission.type], staffed)
  );
}

/** The functions held by at least one active account. */
export async function staffedProfiles(db: DbOrTx): Promise<ReadonlySet<Profile>> {
  const rows = await db.userProfile.findMany({
    where: { user: { active: true } },
    distinct: ["profile"],
    select: { profile: true },
  });
  return new Set(rows.map((r) => r.profile));
}

const FALSE = Prisma.sql`FALSE`;
const anyOf = (parts: Prisma.Sql[]) =>
  parts.length === 0 ? FALSE : Prisma.sql`(${Prisma.join(parts, " OR ")})`;

/** Mirror of `concernedBy(topic, person).has(profile)`, on `persons p`. */
export function topicFunctionSql(
  topic: PersonTopic,
  profile: Profile,
  ctx: VisibilityContext,
): Prisma.Sql {
  const entry = TOPIC_FUNCTIONS[topic].find((f) => f.profile === profile);
  if (!entry) return FALSE;
  if (entry.when === "inScope") return relevesOfSql(profile, ctx);
  return profile === "TOPAZE"
    ? Prisma.sql`TRUE`
    : Prisma.sql`(p.archived_at IS NULL AND p.status <> 'CANDIDATE'::"PersonStatus")`;
}

/**
 * Mirror of `concernsActor()`, on `persons p`. Several topics are one subject:
 * whoever follows it for one of them keeps it from being nobody's.
 */
export function concernsSql(
  actor: Account,
  topic: PersonTopic | readonly PersonTopic[],
  staffed: ReadonlySet<Profile>,
  ctx: VisibilityContext,
): Prisma.Sql {
  const topics = typeof topic === "string" ? [topic] : topic;
  const heldBy = (held: ReadonlySet<Profile>) =>
    anyOf(
      topics.flatMap((t) =>
        TOPIC_FUNCTIONS[t]
          .filter((f) => held.has(f.profile))
          .map((f) => topicFunctionSql(t, f.profile, ctx)),
      ),
    );
  const owned = topics.includes("integration")
    ? Prisma.sql`EXISTS (
          SELECT 1 FROM candidacies oc
          WHERE oc.person_id = p.id AND oc.closed_at IS NULL AND oc.owner_id = ${actor.userId})`
    : FALSE;
  return Prisma.sql`(${heldBy(actor.profiles)} OR NOT ${heldBy(staffed)} OR ${owned})`;
}

/** `trainee`: her training and her integration, one subject. */
export type ConcernedPeople = Record<PersonTopic | "trainee", ReadonlySet<string>>;

/** For each topic, the people it concerns the actor about, without the archived ones: one query. */
export async function concernedPeople(
  db: DbOrTx,
  actor: Actor,
  staffed: ReadonlySet<Profile>,
  ctx: VisibilityContext,
): Promise<ConcernedPeople> {
  const about = (...topics: PersonTopic[]) => concernsSql(actor, topics, staffed, ctx);
  const rows = await db.$queryRaw<({ id: string } & Record<keyof ConcernedPeople, boolean>)[]>`
    SELECT * FROM (
      SELECT p.id, ${about("training")} AS training, ${about("integration")} AS integration,
        ${about("admin")} AS admin, ${about("training", "integration")} AS trainee
      FROM persons p WHERE p.archived_at IS NULL) c
    WHERE c.training OR c.integration OR c.admin OR c.trainee`;
  const idsOf = (topic: keyof ConcernedPeople) =>
    new Set(rows.filter((r) => r[topic]).map((r) => r.id));
  return {
    training: idsOf("training"),
    integration: idsOf("integration"),
    admin: idsOf("admin"),
    trainee: idsOf("trainee"),
  };
}

/** The accounts holding one of the functions, or every account when nobody does. */
export function holdersOrEveryone<A extends Pick<Actor, "profiles">>(
  accounts: readonly A[],
  functions: readonly Profile[],
): A[] {
  const holders = accounts.filter((a) => functions.some((p) => a.profiles.has(p)));
  return holders.length > 0 ? holders : [...accounts];
}

/** What a reminder is about. */
export interface ReminderSubject {
  /** Null: a reminder that every configured recipient receives. */
  topic: ConcernTopic | null;
  person: PersonFacts | null;
  /** Owner of the person's open candidacy. */
  ownerId?: string | null;
  /** Perimeters of the training: ACTION, LASER and FORMAT GP only follow theirs. */
  trainingPerimeters?: readonly Perimeter[];
}

/**
 * The accounts that receive a reminder, among the active ones: those whose
 * function is configured for the rule **and** concerned by the subject. When
 * there is none, the holders of the configured functions; without any holder,
 * everybody. The owner of an open candidacy is added for its integration.
 */
export function reminderReceivers<A extends Account>(
  accounts: readonly A[],
  configured: readonly Profile[],
  { topic, person, ownerId, trainingPerimeters }: ReminderSubject,
): A[] {
  const concerned = topic === null ? null : concernedBy(topic, person);
  const functions = configured.filter(
    (p) =>
      (concerned === null || concerned.has(p)) &&
      (!trainingPerimeters || trainingConcernsProfile(p, trainingPerimeters)),
  );
  const receivers = accounts.filter((a) => functions.some((p) => a.profiles.has(p)));
  const told = receivers.length > 0 ? receivers : holdersOrEveryone(accounts, configured);
  const owner = accounts.find((a) => ownsCandidacy(a, topic, ownerId));
  return owner && !told.includes(owner) ? [...told, owner] : told;
}

/** A function without any active holder, and which part of its work reaches everybody. */
export interface UnheldFunction {
  profile: Profile;
  alerts: boolean;
  reminders: boolean;
}

/**
 * The functions nobody holds and whose work then reaches everybody: their
 * alerts when no other function follows the whole topic (`concernsActor`),
 * their reminders when no rule recipient is held (`reminderReceivers`). A
 * function whose work is still followed by another one is not listed.
 *
 * @param reminderRecipients recipients of each active reminder rule.
 */
export function unheldFunctions(
  staffed: ReadonlySet<Profile>,
  reminderRecipients: readonly (readonly Profile[])[],
): UnheldFunction[] {
  return ALL_PROFILES.filter((p) => !staffed.has(p))
    .map((profile) => ({
      profile,
      alerts: Object.values(TOPIC_FUNCTIONS).some(
        (functions) =>
          functions.some((f) => f.profile === profile) &&
          !functions.some((f) => f.when === "all" && staffed.has(f.profile)),
      ),
      reminders: reminderRecipients.some(
        (rule) => rule.includes(profile) && !rule.some((p) => staffed.has(p)),
      ),
    }))
    .filter((f) => f.alerts || f.reminders);
}
