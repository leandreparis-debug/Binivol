import { ageOn, isMinorOn, MAJORITY_AGE } from "@/lib/age";
import { parseIsoDay } from "@/lib/dossierSchema";

/**
 * Rules of the erasure of the address, the birth and the people to notify once
 * the NIVOL is added (ADR-084, ADR-093). Pure: the only code able to erase is `eraseIfReady`
 * (`sensitive.ts`), which reads the facts under its locks and applies this plan.
 */

/** What goes: the same names on `person_sensitive` and in a dossier (`contact`, `identity`). */
export const ADDRESS_FIELDS = [
  "street",
  "addressComplement",
  "postalCode",
  "city",
  "country",
] as const;
export const BIRTH_FIELDS = ["birthDate", "birthCity", "birthDepartment", "birthCountry"] as const;

/** An address and a birth typed again after an undone integration (already checked by the form). */
export interface AddressAndBirth {
  street: string;
  addressComplement: string | null;
  postalCode: string;
  city: string;
  country: string;
  birthDate: Date;
  birthCity: string;
  birthDepartment: string | null;
  birthCountry: string;
}

/** Why nothing is erased yet, in the order they are said. */
export type WaitReason =
  | "OFF"
  | "NO_NIVOL"
  | "OPEN_CANDIDACY"
  | "DOSSIER_IN_PROGRESS"
  | "ATTESTATION"
  /** A birth is known, but the signed dossier has none: its attestation would be the only proof, without it. */
  | "ATTESTATION_BIRTH"
  /** A birth (or a whole section) is there but cannot be read: she may be a minor. */
  | "UNREADABLE"
  /** No birth date anywhere, and a parent signed or authorised: she may be a minor. */
  | "BIRTH_UNKNOWN";

export interface ErasureFacts {
  /** The setting SENSITIVE_ERASURE is ON. */
  enabled: boolean;
  hasNivol: boolean;
  openCandidacy: boolean;
  /** Sent, signed, being countersigned, or a draft whose link still works. */
  dossierInProgress: boolean;
  /** `NONE`: no complete dossier, so nothing to file. `NO_BIRTH`: see `ATTESTATION_BIRTH`. */
  attestation: "NONE" | "PENDING" | "FILED" | "NO_BIRTH";
  /** Every known birth date: the page and all the dossiers. */
  births: readonly Date[];
  /** A dossier holds something that `readDossierBirth` could not read. */
  unreadable: boolean;
  /**
   * A parent authorised or signed something, and the birth was never erased (an
   * erased birth was an adult's). Without any date, she may be a minor.
   */
  parentInvolved: boolean;
}

export interface ErasurePlan {
  address: boolean;
  /** Date **and** place of birth. */
  birth: boolean;
  /** The people to notify: with the birth, so a minor keeps them until she is 18. */
  contacts: boolean;
  /**
   * A minor: her 18th birthday, the first day the birth and the contacts may go. It gives the
   * birth date away: never in a log, an audit entry or a command output.
   */
  keepUntil: Date | null;
  waits: WaitReason | null;
}

/** An earlier year is a typing mistake (« 0201 » for 2010), not an adult. */
const FIRST_BIRTH_YEAR = 1900;

/** 18th birthday; born on 29 February: 1 March when the year has no 29th. */
function majorityDay(birth: Date): Date {
  return new Date(
    Date.UTC(birth.getUTCFullYear() + MAJORITY_AGE, birth.getUTCMonth(), birth.getUTCDate()),
  );
}

function waitReason(facts: ErasureFacts): WaitReason | null {
  if (!facts.enabled) return "OFF";
  if (!facts.hasNivol) return "NO_NIVOL";
  if (facts.openCandidacy) return "OPEN_CANDIDACY";
  if (facts.dossierInProgress) return "DOSSIER_IN_PROGRESS";
  if (facts.attestation === "PENDING") return "ATTESTATION";
  if (facts.attestation === "NO_BIRTH") return "ATTESTATION_BIRTH";
  if (facts.unreadable || facts.births.some((b) => b.getUTCFullYear() < FIRST_BIRTH_YEAR)) {
    return "UNREADABLE";
  }
  if (facts.births.length === 0 && facts.parentInvolved) return "BIRTH_UNKNOWN";
  return null;
}

/**
 * What may be erased on `day` (a Paris day, `toParisDay`). One copy that says
 * minor is enough to keep the birth and the people to notify. In doubt (`UNREADABLE`, `BIRTH_UNKNOWN`),
 * nothing goes; without any date nor any trace of a parent, everything does.
 */
export function erasurePlan(facts: ErasureFacts, day: Date): ErasurePlan {
  const youngest = youngestBirth(facts.births);
  const age = ageOn(youngest, day);
  const keepUntil = youngest && age !== null && age < MAJORITY_AGE ? majorityDay(youngest) : null;
  const waits = waitReason(facts);
  return {
    address: waits === null,
    birth: waits === null && keepUntil === null,
    contacts: waits === null && keepUntil === null,
    keepUntil,
    waits,
  };
}

/** The latest birth date, or null. */
export function youngestBirth(births: readonly Date[]): Date | null {
  return births.reduce<Date | null>((max, b) => (max && max >= b ? max : b), null);
}

/** Before 1900 or after `day`: a typing mistake, neither an adult nor a minor. */
export function isDoubtfulBirth(birth: Date, day: Date): boolean {
  return birth.getUTCFullYear() < FIRST_BIRTH_YEAR || birth > day;
}

/** The only birth still written once the NIVOL is added or the values erased: a minor's. */
export function isMinorsBirth(birth: Date | null | undefined, day: Date): birth is Date {
  return !!birth && !isDoubtfulBirth(birth, day) && isMinorOn(birth, day);
}

/**
 * Does `next` correct the birth of the page? The stored one is doubtful or a
 * minor's, `next` is a real date: otherwise a typing mistake would wait for ever.
 */
export function correctsBirth(
  stored: Date | null | undefined,
  next: Date | null | undefined,
  day: Date,
): boolean {
  if (!stored || !next || isDoubtfulBirth(next, day)) return false;
  return isDoubtfulBirth(stored, day) || isMinorOn(stored, day);
}

/** Something owed and not erased (`erasureOverdue`). Says what and why, never the values. */
export interface OverdueErasure {
  /**
   * `READY`: nothing is missing, the next try erases. `LATE`: it was so for the
   * last daily task already. `ATTESTATION_FILE`: only the file of the attestation
   * is missing, or the storage cannot be reached.
   */
  reason: WaitReason | "READY" | "LATE" | "ATTESTATION_FILE";
  /**
   * With `UNREADABLE`: only an unsent draft cannot be read (a birth typed
   * halfway). It never solves itself: somebody has to correct that draft.
   */
  unreadableDraft: boolean;
  address: boolean;
  birth: boolean;
  contacts: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
/** Absent, null, a blank text or an empty list. */
export const isEmpty = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === "string" && v.trim() === "") ||
  (Array.isArray(v) && v.length === 0);

/**
 * The birth date of a dossier, from its JSON as stored, whatever its version.
 * Only an absent or empty value means « no date ». `unreadable`: something is
 * there that this code cannot read, or could not remove.
 */
export function readDossierBirth(data: unknown): { birth: Date | null; unreadable: boolean } {
  const doubt = { birth: null, unreadable: true };
  if (!isObject(data)) return { birth: null, unreadable: !isEmpty(data) };
  const { identity, contact, emergency } = data;
  if ([identity, contact, emergency].some((s) => !isObject(s) && !isEmpty(s))) return doubt;
  // Out of its section: never removed by the erasure.
  if ([...ADDRESS_FIELDS, ...BIRTH_FIELDS].some((f) => !isEmpty(data[f]))) return doubt;
  const value = isObject(identity) ? identity.birthDate : undefined;
  if (isEmpty(value)) return { birth: null, unreadable: false };
  const text = typeof value === "string" ? value.trim() : "";
  const birth = parseIsoDay(text);
  // « 0020-05-04 » is read as 1920 by `Date.UTC`: it must give the same text back.
  return birth?.toISOString().slice(0, 10) === text ? { birth, unreadable: false } : doubt;
}
