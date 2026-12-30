import type { z } from "zod";
import type { Person } from "@/generated/prisma/client";
import type {
  archiveListItemSchema,
  identitySchema,
  nivolCorrectionSchema,
  personListItemSchema,
  statusChangeSchema,
} from "@/lib/personForms";
import { withAudit } from "../audit";
import type { Db } from "../db";
import { DomainError, translateDbError } from "../errors";
import type { Actor } from "../policy/types";
import { toParisDay } from "@/lib/dates";
import { numericSettings } from "../settings";
import { decideStatusChange, purgeEligibleAt } from "../statusRules";
import { settleTrack } from "./trainees";

/**
 * Write side of the person page. The caller (a `defineAction`) has already
 * validated the input with the schemas of `src/lib/personForms.ts` and
 * authorised the action on the person. Every change goes through
 * `withAudit`, field by field.
 *
 * Concurrency: two responsibles editing the same person → the **last save
 * wins**; the audit keeps both changes (docs/decisions.md, ADR-029).
 */

const auditActor = (actor: Actor) => ({ userId: actor.userId, label: actor.name });

export type StatusChange = z.output<typeof statusChangeSchema>;

type PauseState = Pick<Person, "status" | "pausedAt" | "pauseUntil" | "pauseReason">;
type SeenState = NonNullable<StatusChange["seen"]>;

const sameDay = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

const sameState = (before: PauseState, seen: SeenState) =>
  before.status === seen.status && sameDay(before.pauseUntil, seen.pauseUntil);

/** The pause asked is already the one saved: the same window was sent twice. */
function isSavedPause(
  before: PauseState,
  input: StatusChange,
  seen: SeenState,
  today: Date,
): boolean {
  const extending = seen.status === "PAUSED";
  return (
    before.status === "PAUSED" &&
    sameDay(before.pauseUntil, input.pauseUntil) &&
    // An extension keeps the start of the pause, and its reason unless one is given.
    (extending || sameDay(before.pausedAt, input.pausedAt ?? today)) &&
    ((extending && input.pauseReason === null) || before.pauseReason === input.pauseReason)
  );
}

/** A pause already begun only gets another planned return, from tomorrow. */
function checkNewReturn(
  before: { pausedAt: Date | null; pauseUntil: Date | null },
  until: Date | null,
  today: Date,
): void {
  if (!until || until.getTime() === before.pauseUntil?.getTime())
    throw new DomainError(
      "INVALID_DATA",
      "C'est déjà son statut. Choisis une autre date de reprise.",
    );
  if (until.getTime() <= today.getTime())
    throw new DomainError("INVALID_DATA", "Choisis une date à partir de demain.");
  if (before.pausedAt && until < before.pausedAt)
    throw new DomainError("INVALID_DATA", "La reprise prévue est avant le début de la pause.");
}

/**
 * Changes the status (the return of a former volunteer has its own action),
 * by the pure rules of `statusRules.ts`, in **one transaction**:
 * - PAUSED: start (default today), planned return and reason kept on the
 *   person; leaving PAUSED clears them (« reprise », traced);
 * - PAUSED → PAUSED: another planned return, from tomorrow. The pause keeps its
 *   start, and its reason unless a new one is given;
 * - LEFT: date and reason required; `purgeEligibleAt` = departure +
 *   RETENTION_YEARS_AFTER_LEAVE years; optionally the current appointments
 *   end and the current mentorships close on the departure day;
 * - ACTIVE: a valid NIVOL is required, unless the person was imported;
 *   LEFT → ACTIVE (« retour d'un ancien ») needs a reason;
 * - leaving LEFT clears `leftAt`, `leftReason`, `leftComment` and
 *   `purgeEligibleAt`;
 * - her track as a trainee closes with the departure, and a return takes it up
 *   again (`settleTrack`).
 * The audit keeps the history (shown in the timeline). With `seen` (what the
 * window showed), a pause is refused when the status or the planned return changed
 * meanwhile, unless it is the same save sent twice.
 */
export async function changePersonStatus(
  db: Db,
  actor: Actor,
  input: StatusChange,
  today: Date = toParisDay(),
  options: { onlyReturn?: boolean } = {},
): Promise<{ endedAppointments: number; endedMentorships: number }> {
  const { retentionYears } = await numericSettings(db);
  try {
    return await withAudit(db, auditActor(actor), async (tx, audit) => {
      // Locked before the status is read: a departure and a return never cross.
      await tx.$queryRaw`SELECT id FROM persons WHERE id = ${input.personId} FOR UPDATE`;
      const before = await tx.person.findUniqueOrThrow({ where: { id: input.personId } });
      if (input.status === "PAUSED" && input.seen && !sameState(before, input.seen)) {
        if (isSavedPause(before, input, input.seen, today))
          return { endedAppointments: 0, endedMentorships: 0 };
        throw new DomainError("INVALID_DATA", "Son statut a changé entre-temps. Recharge la page.");
      }
      const decision = decideStatusChange(before.status, input.status);
      if (!decision.allowed) throw new DomainError("INVALID_DATA", decision.reason);
      if (options.onlyReturn && decision.kind !== "return") {
        throw new DomainError("INVALID_DATA", "Seule une personne partie peut faire son retour.");
      }
      if (input.status === "ACTIVE" && !before.nivol && !before.legacyImport) {
        throw new DomainError(
          "NIVOL_REQUIRED",
          "Impossible de passer en Actif sans NIVOL : il est attribué par Gaia (assistant Gaia).",
        );
      }
      if (decision.requires.includes("reason") && !input.reason) {
        throw new DomainError("INVALID_DATA", "Le motif du retour est obligatoire.");
      }
      const extending = decision.kind === "extend";
      if (extending) checkNewReturn(before, input.pauseUntil, today);
      const leaving = input.status === "LEFT";
      const pausing = input.status === "PAUSED";
      const data = {
        status: input.status,
        leftAt: leaving ? input.leftAt : null,
        leftReason: leaving ? input.leftReason : null,
        leftComment: leaving ? input.leftComment : null,
        purgeEligibleAt:
          leaving && input.leftAt ? purgeEligibleAt(input.leftAt, retentionYears) : null,
        pausedAt: extending ? before.pausedAt : pausing ? (input.pausedAt ?? today) : null,
        pauseUntil: pausing ? input.pauseUntil : null,
        pauseReason: pausing
          ? (input.pauseReason ?? (extending ? before.pauseReason : null))
          : null,
      };
      const after = await tx.person.update({
        where: { id: input.personId },
        data: { ...data, updatedById: actor.userId },
      });
      audit.updated("Person", input.personId, before, after);
      if (input.reason) {
        audit.log({
          action: "UPDATE",
          entity: "Person",
          entityId: input.personId,
          field: "statusReason",
          newValue: { kind: decision.kind, reason: input.reason },
        });
      }
      let endedAppointments = 0;
      let endedMentorships = 0;
      if (leaving && input.leftAt) {
        const end = input.leftAt;
        if (input.endAppointments) {
          const current = await tx.appointment.findMany({
            where: {
              personId: input.personId,
              cancelledAt: null,
              OR: [{ endDate: null }, { endDate: { gt: end } }],
            },
          });
          for (const a of current) {
            const ended = await tx.appointment.update({
              where: { id: a.id },
              data: {
                endDate: a.startDate && a.startDate > end ? a.startDate : end,
                updatedById: actor.userId,
              },
            });
            audit.updated("Appointment", a.id, a, ended);
            endedAppointments += 1;
          }
        }
        if (input.endMentorships) {
          const current = await tx.mentorship.findMany({
            where: {
              OR: [{ menteeId: input.personId }, { mentorId: input.personId }],
              AND: [{ OR: [{ endDate: null }, { endDate: { gt: end } }] }],
            },
          });
          for (const m of current) {
            const ended = await tx.mentorship.update({
              where: { id: m.id },
              data: {
                endDate: m.startDate > end ? m.startDate : end,
                note: [m.note, "Clos au départ."].filter(Boolean).join(" "),
                updatedById: actor.userId,
              },
            });
            audit.updated("Mentorship", m.id, m, ended);
            endedMentorships += 1;
          }
        }
      }
      if (leaving) await settleTrack(tx, audit, actor, input.personId, today, "LEFT");
      else if (before.status === "LEFT")
        await settleTrack(tx, audit, actor, input.personId, today, "RETURNED");
      return { endedAppointments, endedMentorships };
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

export type IdentityUpdate = z.output<typeof identitySchema>;

/** Identity and contact (`person.update`). The NIVOL and the CRF e-mail are untouched. */
export async function updatePersonIdentity(
  db: Db,
  actor: Actor,
  input: IdentityUpdate,
): Promise<void> {
  const { personId, ...data } = input;
  try {
    await withAudit(db, auditActor(actor), async (tx, audit) => {
      const before = await tx.person.findUniqueOrThrow({ where: { id: personId } });
      const after = await tx.person.update({
        where: { id: personId },
        data: { ...data, updatedById: actor.userId },
      });
      audit.updated("Person", personId, before, after);
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/**
 * « Encadre des mineurs » (`person.update`), the only way to change it here. Ticked, the B3 of the
 * year is asked; unticked, it no longer is, and what was seen is kept (ADR-092).
 */
export async function setMinorSupervisor(
  db: Db,
  actor: Actor,
  { personId, supervises }: { personId: string; supervises: boolean },
): Promise<void> {
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const before = await tx.person.findUniqueOrThrow({ where: { id: personId } });
    if (before.regularMinorSupervisor === supervises) return;
    const after = await tx.person.update({
      where: { id: personId },
      data: { regularMinorSupervisor: supervises, updatedById: actor.userId },
    });
    audit.updated("Person", personId, before, after);
  });
}

export type NivolCorrection = z.output<typeof nivolCorrectionSchema>;

/**
 * Corrects the NIVOL (`person.nivol.correct`): normalised by the
 * schema, refused when another person holds it, reason recorded in the audit.
 * Never a first NIVOL for a candidate: finalising adds it, with all that follows.
 */
export async function correctPersonNivol(
  db: Db,
  actor: Actor,
  input: NivolCorrection,
): Promise<void> {
  try {
    await withAudit(db, auditActor(actor), async (tx, audit) => {
      const before = await tx.person.findUniqueOrThrow({ where: { id: input.personId } });
      if (before.nivol === null && before.status === "CANDIDATE") {
        throw new DomainError(
          "INVALID_DATA",
          "Cette personne n'a pas encore de NIVOL : il s'ajoute en finalisant son intégration.",
        );
      }
      if (before.nivol === input.nivol) {
        throw new DomainError("INVALID_DATA", "Ce NIVOL est déjà celui de la personne.");
      }
      const holder = await tx.person.findUnique({
        where: { nivol: input.nivol },
        select: { id: true, ref: true },
      });
      if (holder) {
        throw new DomainError(
          "NIVOL_TAKEN",
          `Ce NIVOL est déjà attribué à une autre personne (${holder.ref}).`,
        );
      }
      await tx.person.update({
        where: { id: input.personId },
        data: { nivol: input.nivol, updatedById: actor.userId },
      });
      audit.log({
        action: "UPDATE",
        entity: "Person",
        entityId: input.personId,
        field: "nivol",
        oldValue: before.nivol,
        newValue: { value: input.nivol, reason: input.reason },
      });
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

export type ListItem = z.output<typeof personListItemSchema>;

const ENTITY = {
  annex: "PersonAnnex",
  skill: "PersonSkill",
  language: "PersonLanguage",
  license: "PersonLicense",
} as const;

function notFound(): never {
  throw new DomainError("INVALID_DATA", "Élément introuvable sur cette fiche.");
}

/** Adds or edits an annex competence, a skill, a language or a driving licence. */
export async function savePersonListItem(db: Db, actor: Actor, input: ListItem): Promise<void> {
  const who = { createdById: actor.userId, updatedById: actor.userId };
  try {
    await withAudit(db, auditActor(actor), async (tx, audit) => {
      const { personId } = input;
      const entity = ENTITY[input.list];
      switch (input.list) {
        case "annex": {
          const data = { code: input.code, label: input.label, validUntil: input.validUntil };
          if (!input.id) {
            const row = await tx.personAnnex.create({ data: { personId, ...data, ...who } });
            audit.created(entity, row.id, row);
            return;
          }
          const before = await tx.personAnnex.findFirst({
            where: { id: input.id, personId, archivedAt: null },
          });
          if (!before) notFound();
          const after = await tx.personAnnex.update({
            where: { id: input.id },
            data: { ...data, updatedById: actor.userId },
          });
          audit.updated(entity, input.id, before, after);
          return;
        }
        case "skill":
        case "language": {
          // The form requires a level: whatever was there, it is now declared.
          if (!input.id) {
            const row =
              input.list === "skill"
                ? await tx.personSkill.create({
                    data: { personId, label: input.label, level: input.level, ...who },
                  })
                : await tx.personLanguage.create({
                    data: { personId, label: input.label, level: input.level, ...who },
                  });
            audit.created(entity, row.id, row);
            return;
          }
          const before =
            input.list === "skill"
              ? await tx.personSkill.findFirst({
                  where: { id: input.id, personId, archivedAt: null },
                })
              : await tx.personLanguage.findFirst({
                  where: { id: input.id, personId, archivedAt: null },
                });
          if (!before) notFound();
          const after =
            input.list === "skill"
              ? await tx.personSkill.update({
                  where: { id: input.id },
                  data: {
                    label: input.label,
                    level: input.level,
                    levelDeclared: true,
                    updatedById: actor.userId,
                  },
                })
              : await tx.personLanguage.update({
                  where: { id: input.id },
                  data: {
                    label: input.label,
                    level: input.level,
                    levelDeclared: true,
                    updatedById: actor.userId,
                  },
                });
          audit.updated(entity, input.id, before, after);
          return;
        }
        case "license": {
          // One row per category: re-adding an archived category brings it back.
          const existing = await tx.personLicense.findUnique({
            where: { personId_category: { personId, category: input.category } },
          });
          if (existing && existing.id !== input.id && existing.archivedAt === null) {
            throw new DomainError("INVALID_DATA", `Le permis ${input.category} est déjà indiqué.`);
          }
          if (existing && existing.archivedAt !== null) {
            const after = await tx.personLicense.update({
              where: { id: existing.id },
              data: { archivedAt: null, updatedById: actor.userId },
            });
            audit.updated(entity, existing.id, existing, after);
            if (input.id && input.id !== existing.id) await archiveLicense(input.id);
            return;
          }
          if (!input.id) {
            const row = await tx.personLicense.create({
              data: { personId, category: input.category, ...who },
            });
            audit.created(entity, row.id, row);
            return;
          }
          const before = await tx.personLicense.findFirst({
            where: { id: input.id, personId, archivedAt: null },
          });
          if (!before) notFound();
          const after = await tx.personLicense.update({
            where: { id: input.id },
            data: { category: input.category, updatedById: actor.userId },
          });
          audit.updated(entity, input.id, before, after);
          return;
        }
      }

      async function archiveLicense(id: string) {
        const row = await tx.personLicense.findFirst({ where: { id, personId, archivedAt: null } });
        if (!row) return;
        await tx.personLicense.update({ where: { id }, data: { archivedAt: new Date() } });
        audit.archived(entity, id);
      }
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

export type ArchiveListItem = z.output<typeof archiveListItemSchema>;

/** Archives an item of the person's lists (never a physical deletion). */
export async function archivePersonListItem(
  db: Db,
  actor: Actor,
  input: ArchiveListItem,
): Promise<void> {
  await withAudit(db, auditActor(actor), async (tx, audit) => {
    const where = { id: input.id, personId: input.personId, archivedAt: null };
    const data = { archivedAt: new Date(), updatedById: actor.userId };
    const count =
      input.list === "annex"
        ? (await tx.personAnnex.updateMany({ where, data })).count
        : input.list === "skill"
          ? (await tx.personSkill.updateMany({ where, data })).count
          : input.list === "language"
            ? (await tx.personLanguage.updateMany({ where, data })).count
            : (await tx.personLicense.updateMany({ where, data })).count;
    if (count === 0) notFound();
    audit.archived(ENTITY[input.list], input.id);
  });
}
