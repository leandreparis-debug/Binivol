import type { ErasedDates, PlannedErasure } from "@/lib/erasureTexts";
import { toParisDay } from "@/lib/dates";
import { automationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import type { OverdueErasure } from "../erasure";
import { authorize } from "../policy/can";
import type { Actor, PersonFacts } from "../policy/types";
import {
  attestationBirthErased,
  birthWaitsForMajority,
  erasureAnnouncement,
  erasureDates,
  erasureOverdue,
  hasContacts,
  knownMinor,
} from "../sensitive";
import type { StorageService } from "../storage";

/**
 * What the screens are told about the erasure of the address, the birth
 * and the people to notify (ADR-084, ADR-093): what will go, what went and when, what waits. Read only, and never
 * a value: not journaled.
 */

async function planned(db: DbOrTx, personId: string, now: Date): Promise<PlannedErasure> {
  const announced = await erasureAnnouncement(db, personId, now);
  const on = (await automationSettings(db)).sensitiveErasure === "ON";
  return {
    announced,
    keepsBirth:
      on &&
      announced !== "UNREADABLE" &&
      announced !== "BIRTH_UNKNOWN" &&
      (await knownMinor(db, personId, toParisDay(now))) === true,
  };
}

export interface ArrivalErasure extends PlannedErasure {
  erased: ErasedDates;
  /** The NIVOL is refused until the birth is typed again (`finalizeCandidacy`). */
  birthRequired: boolean;
}

/** For « Finaliser l'intégration », the undo and the Gaia sheet (`candidacy.manage`). */
export async function arrivalErasure(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  now: Date = new Date(),
): Promise<ArrivalErasure> {
  authorize(actor, "candidacy.manage", { person: facts });
  const { nivol } = await db.person.findUniqueOrThrow({
    where: { id: personId },
    select: { nivol: true },
  });
  return {
    ...(await planned(db, personId, now)),
    erased: await shownDates(db, personId),
    birthRequired: nivol === null && (await attestationBirthErased(db, personId)),
  };
}

/**
 * The dates to show. People to notify noted again since (a dossier reported by an older
 * version, which does not know that date) are there: the card must not say they are erased.
 */
async function shownDates(db: DbOrTx, personId: string): Promise<ErasedDates> {
  const dates = await erasureDates(db, personId);
  if (!dates.contacts || !(await hasContacts(db, personId))) return dates;
  return { ...dates, contacts: null };
}

export interface SensitiveErasure {
  /** An application is open: what adding the NIVOL will erase. */
  before: PlannedErasure | null;
  erased: ErasedDates;
  /** A minor's birth and people to notify, kept until she is 18, then erased by itself. */
  birthWaits: boolean;
  waiting: OverdueErasure | null;
}

/** For the sensitive card (`person.sensitive.read`). Null: nothing to say, as while the setting is OFF. */
export async function sensitiveErasure(
  db: DbOrTx,
  actor: Actor,
  personId: string,
  facts: PersonFacts,
  now: Date = new Date(),
  storage?: StorageService,
): Promise<SensitiveErasure | null> {
  authorize(actor, "person.sensitive.read", { person: facts });
  const open = (await db.candidacy.count({ where: { personId, closedAt: null } })) > 0;
  const plan = open ? await planned(db, personId, now) : null;
  const view: SensitiveErasure = {
    before: plan && (plan.announced !== "NONE" || plan.keepsBirth) ? plan : null,
    erased: await shownDates(db, personId),
    birthWaits: !open && (await birthWaitsForMajority(db, personId, now)),
    waiting: open ? null : await erasureOverdue(db, personId, now, storage),
  };
  const { before, erased, birthWaits, waiting } = view;
  return before || erased.address || erased.birth || erased.contacts || birthWaits || waiting
    ? view
    : null;
}
