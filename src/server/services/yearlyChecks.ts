import type { YearlyCheckKind } from "@/generated/prisma/enums";
import { toParisDay } from "@/lib/dates";
import type { YearlyCheckInput } from "@/lib/followUpForms";
import { yearlyCheckLabel } from "@/lib/labels";
import { withAudit } from "../audit";
import type { DbOrTx, Tx } from "../db";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor, PersonFacts } from "../policy/types";
import { lastB3, lockLastB3, writeLastB3, type LastB3 } from "../sensitive";

/**
 * What a responsible sees once per civil year and ticks on the page of a person (ADR-092): the B3,
 * and the authorisation to drive. Each year is a row; unticking cancels it, with its trace. The B3
 * is only for somebody who supervises minors; what was seen stays when she no longer does.
 *
 * The page of the person also keeps the last B3 (`b3CheckedAt`): the import of the workbook and the
 * previous version of Binivole write it alone, so a date of this year without a row counts too.
 */

export interface YearTick {
  on: Date;
  /** Null: taken from the workbook, or an account that no longer exists. */
  by: string | null;
}

export interface YearlyChecks extends Record<YearlyCheckKind, YearTick | null> {
  year: number;
  /** « Encadre des mineurs ». Without it, no B3 is asked, shown or accepted. */
  minors: boolean;
}

const inYear = (last: LastB3 | null, year: number) =>
  last?.on.getUTCFullYear() === year ? last : null;

/** What is ticked for the year of `day`: whether, when and by whom, nothing of what was read. */
export async function yearlyChecks(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  day: Date = toParisDay(),
): Promise<YearlyChecks> {
  authorize(actor, "b3.manage", { person: facts });
  const year = day.getUTCFullYear();
  const [rows, last, person] = await Promise.all([
    db.yearlyCheck.findMany({ where: { personId, year, cancelledAt: null } }),
    lastB3(db, personId),
    db.person.findUnique({ where: { id: personId }, select: { regularMinorSupervisor: true } }),
  ]);
  const minors = person?.regularMinorSupervisor === true;
  const b3 = minors ? inYear(last, year) : null;
  const driving = rows.find((r) => r.kind === "DRIVING");
  const byIds = [b3?.byId, driving?.checkedById].flatMap((id) => (id ? [id] : []));
  const names = new Map(
    byIds.length > 0
      ? (
          await db.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } })
        ).map((u) => [u.id, u.name])
      : [],
  );
  const by = (id: string | null) => (id && names.get(id)) ?? null;
  return {
    year,
    minors,
    B3: b3 && { on: b3.on, by: by(b3.byId) },
    DRIVING: driving ? { on: driving.checkedOn, by: by(driving.checkedById) } : null,
  };
}

/** A last B3 known by its date alone becomes the row of its year, before anything replaces it. */
async function keepLastB3(tx: Tx, personId: string, last: LastB3 | null): Promise<void> {
  if (!last) return;
  const key = { personId, kind: "B3" as const, year: last.on.getUTCFullYear() };
  if (await tx.yearlyCheck.findFirst({ where: { ...key, cancelledAt: null } })) return;
  await tx.yearlyCheck.create({ data: { ...key, checkedOn: last.on, checkedById: last.byId } });
}

/** Ticks or unticks one box, for the current year only. */
export async function setYearlyCheck(
  db: DbOrTx,
  actor: Actor,
  { personId, kind, year, checked }: YearlyCheckInput,
  day: Date = toParisDay(),
): Promise<void> {
  const facts = await loadPersonFacts(db, personId, day);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "b3.manage", { person: facts });
  if (year !== day.getUTCFullYear())
    throw new DomainError("INVALID_DATA", "L'année a changé. Recharge la page.");
  const name = yearlyCheckLabel(kind, year);
  await withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    // One tick at a time on this person, for both boxes.
    const last = await lockLastB3(tx, personId);
    if (kind === "B3") {
      // Read under the lock: a screen may have been left open.
      const person = await tx.person.findUnique({
        where: { id: personId },
        select: { regularMinorSupervisor: true },
      });
      if (person?.regularMinorSupervisor !== true)
        throw new DomainError(
          "INVALID_DATA",
          "Cette personne n'encadre pas de mineurs : le B3 n'est pas demandé. Recharge la page.",
        );
      await keepLastB3(tx, personId, last);
    }
    const key = { personId, kind };
    const standing = await tx.yearlyCheck.findFirst({ where: { ...key, year, cancelledAt: null } });
    if (checked) {
      if (standing)
        throw new DomainError("INVALID_DATA", `« ${name} » est déjà coché. Recharge la page.`);
      const row = await tx.yearlyCheck.create({
        data: { ...key, year, checkedOn: day, checkedById: actor.userId },
      });
      audit.created("YearlyCheck", row.id, row);
      if (kind === "B3")
        await writeLastB3(tx, audit, actor.userId, personId, { on: day, byId: actor.userId });
      return;
    }
    if (!standing)
      throw new DomainError("INVALID_DATA", `« ${name} » n'est pas coché. Recharge la page.`);
    await tx.yearlyCheck.update({
      where: { id: standing.id },
      data: { cancelledAt: new Date(), cancelledById: actor.userId },
    });
    audit.cancelled("YearlyCheck", standing.id);
    if (kind === "B3") {
      const previous = await tx.yearlyCheck.findFirst({
        where: { ...key, cancelledAt: null },
        orderBy: { year: "desc" },
      });
      await writeLastB3(
        tx,
        audit,
        actor.userId,
        personId,
        previous && { on: previous.checkedOn, byId: previous.checkedById },
      );
    }
  });
}
