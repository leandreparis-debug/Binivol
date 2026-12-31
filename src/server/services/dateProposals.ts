import { formatDate, toParisDay } from "@/lib/dates";
import type { DirectoryQuery } from "@/lib/directoryFilters";
import type { NoteProposal } from "@/lib/proposalForms";
import { skillLabel } from "@/lib/skillLabel";
import { withAudit } from "../audit";
import type { Db } from "../db";
import { DomainError } from "../errors";
import { authorize, canSome } from "../policy/can";
import { loadPersonFactsMany } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { heldThrough } from "../qualification";
import { awaitsConfirmation, waitsForDate } from "../trainingNeeds";
import { directoryIds } from "./directory";
import { PSE_CODES, pseGate } from "./trainees";
import { lockPersons, trainingDates } from "./trainingDates";
import { loadTrainingNeeds } from "./trainingNeeds";

/**
 * « Proposer des dates » (ADR-104): the people to write to about one training,
 * then a line in the journal of each one. Nothing is sent from here, and a date
 * proposed is no registration.
 */

/** Beginning of the journal line, also how the last proposal is found again. */
const NOTE_START = "Dates proposées par mail pour ";
const notePrefix = (name: string) => `${NOTE_START}${name} : `;

export interface ProposalPerson {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** Never passed, to do again, or passed for good (she asked for it all the same). */
  state: "NEVER" | "AGAIN" | "VALID";
  /** Last valid day still to come. */
  until: Date | null;
  /** The last time dates were noted as proposed to her. */
  proposedAt: Date | null;
}

export interface ProposalPage {
  referenceId: string;
  name: string;
  people: ProposalPerson[];
  /** Left out: a date taken or a result awaited, not allowed yet (PSE), left or archived. */
  leftOut: { planned: number; notReady: number; gone: number };
  /** Known dates to come. */
  dates: { startDate: Date; endDate: Date | null; place: string | null }[];
}

/** The code itself when dates of it can be proposed: a training in use, not a function. */
export async function proposableTraining(
  db: Db,
  actor: Actor,
  code: string,
): Promise<string | null> {
  if (!canSome(actor, "trainingSession.manage")) return null;
  const found = await db.referenceItem.count({ where: { code, kind: "TRAINING", active: true } });
  return found > 0 ? code : null;
}

/** `directory`: the people of that search; otherwise those of « À inscrire ». Null: no such training. */
export async function proposalPage(
  db: Db,
  actor: Actor,
  { code, directory }: { code: string; directory: DirectoryQuery | null },
  day: Date = toParisDay(),
): Promise<ProposalPage | null> {
  authorize(actor, "trainingSession.manage");
  const reference = await db.referenceItem.findUnique({
    where: { code },
    select: { id: true, label: true, kind: true, active: true },
  });
  if (!reference?.active || reference.kind !== "TRAINING") return null;
  const name = skillLabel(code, reference.label);
  const [ids, { upcoming }] = await Promise.all([
    directory
      ? directoryIds(db, actor, directory, day)
      : loadTrainingNeeds(db, actor, day).then((groups) =>
          groups.flatMap((g) =>
            g.referenceId === reference.id ? g.people.map((p) => p.personId) : [],
          ),
        ),
    trainingDates(db, actor, day),
  ]);
  const rows = await db.person.findMany({
    where: { id: { in: ids }, archivedAt: null, status: { not: "LEFT" } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      usageName: true,
      email: true,
      phone: true,
      trainingRecords: {
        where: {
          cancelledAt: null,
          reference: { code: { in: [code, ...heldThrough(code)] } },
        },
        select: {
          result: true,
          date: true,
          expiresAt: true,
          cancelledAt: true,
          reference: { select: { code: true } },
          session: { select: { startDate: true, endDate: true, cancelledAt: true } },
        },
      },
      comments: {
        where: { archivedAt: null, body: { startsWith: notePrefix(name) } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
    },
  });
  const blocks = PSE_CODES.includes(code)
    ? await pseGate(
        db,
        rows.map((p) => p.id),
        day,
      )
    : [];
  const blocked = new Set(blocks.map((b) => b.personId));
  const ready = rows.filter((p) => !blocked.has(p.id));
  // « À inscrire » already left them out, with the same rule.
  const waits = (p: (typeof rows)[number]) =>
    directory !== null &&
    [...Map.groupBy(p.trainingRecords, (r) => r.reference.code).values()].some((lines) =>
      lines.some((r) => waitsForDate(r, lines, day) || awaitsConfirmation(r, day)),
    );
  const people = ready
    .filter((p) => !waits(p))
    .map((p): ProposalPerson => {
      const passes = p.trainingRecords.filter((r) => r.result === "PASSED");
      const [until] = passes
        .flatMap((r) => (r.expiresAt && r.expiresAt >= day ? [r.expiresAt] : []))
        .sort((a, b) => b.getTime() - a.getTime());
      return {
        id: p.id,
        name: `${p.firstName} ${p.usageName ?? p.lastName}`,
        email: p.email,
        phone: p.phone,
        state:
          passes.length === 0
            ? "NEVER"
            : passes.some((r) => r.expiresAt === null)
              ? "VALID"
              : "AGAIN",
        until: until ?? null,
        proposedAt: p.comments[0]?.createdAt ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return {
    referenceId: reference.id,
    name,
    people,
    leftOut: {
      planned: ready.length - people.length,
      notReady: blocked.size,
      gone: new Set(ids).size - rows.length,
    },
    dates: upcoming
      .filter((d) => d.referenceId === reference.id && d.startDate >= day)
      .map(({ startDate, endDate, place }) => ({ startDate, endDate, place })),
  };
}

/** For the « Formations » tab of her page: the last proposals noted in her journal, « ECG : 16/01/2027. » */
export async function personProposals(
  db: Db,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
): Promise<{ id: string; at: Date; author: string; text: string }[]> {
  authorize(actor, "person.full.read", { person: facts });
  const rows = await db.personComment.findMany({
    where: { personId, archivedAt: null, body: { startsWith: NOTE_START } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 5,
    select: { id: true, createdAt: true, body: true, author: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt,
    author: r.author.name,
    text: r.body.slice(NOTE_START.length),
  }));
}

const period = ({ day, lastDay }: NoteProposal["dates"][number]) =>
  lastDay && lastDay !== day
    ? `du ${formatDate(new Date(day))} au ${formatDate(new Date(lastDay))}`
    : formatDate(new Date(day));

/** Notes the dates in the journal of each person, all or nobody. The same line of the day is not written twice. */
export async function noteProposal(
  db: Db,
  actor: Actor,
  input: NoteProposal,
  now: Date = new Date(),
): Promise<{ noted: number }> {
  const personIds = [...new Set(input.personIds)];
  const reference = await db.referenceItem.findUnique({
    where: { id: input.referenceId },
    select: { code: true, label: true },
  });
  const facts = await loadPersonFactsMany(db, personIds);
  if (!reference || facts.size < personIds.length)
    throw new DomainError("INVALID_DATA", "La liste a changé. Recharge la page.");
  for (const person of facts.values()) authorize(actor, "journal.write", { person });
  const dates = [...input.dates].sort((a, b) => a.day.localeCompare(b.day)).map(period);
  const body = `${notePrefix(skillLabel(reference.code, reference.label))}${dates.join(", ")}.`;
  return withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    // One at a time for the same people: a second click waits, then finds the lines.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`proposal:${input.referenceId}`}))::text`;
    if ((await lockPersons(tx, personIds)).length < personIds.length)
      throw new DomainError("INVALID_DATA", "La liste a changé. Recharge la page.");
    const same = await tx.personComment.findMany({
      where: {
        personId: { in: personIds },
        body,
        archivedAt: null,
        createdAt: { gte: new Date(now.getTime() - 25 * 3_600_000) },
      },
      select: { personId: true, createdAt: true },
    });
    const today = toParisDay(now).getTime();
    const told = new Set(
      same.filter((c) => toParisDay(c.createdAt).getTime() === today).map((c) => c.personId),
    );
    const created = await tx.personComment.createManyAndReturn({
      data: personIds
        .filter((id) => !told.has(id))
        .map((personId) => ({ personId, authorId: actor.userId, body })),
    });
    for (const comment of created) audit.created("PersonComment", comment.id, comment);
    return { noted: created.length };
  });
}
