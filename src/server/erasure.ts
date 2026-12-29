import { ageOn, MAJORITY_AGE } from "@/lib/age";

/**
 * Rules of the erasure of the address and birth once the NIVOL is added
 * (ADR-084). Pure: the only code able to erase is `eraseIfReady`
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
  "OFF" | "NO_NIVOL" | "OPEN_CANDIDACY" | "DOSSIER_IN_PROGRESS" | "ATTESTATION";

export interface ErasureFacts {
  /** The setting SENSITIVE_ERASURE is ON. */
  enabled: boolean;
  hasNivol: boolean;
  openCandidacy: boolean;
  /** Sent, signed, being countersigned, or a draft whose link still works. */
  dossierInProgress: boolean;
  /** `NONE`: no complete dossier, so nothing to file. */
  attestation: "NONE" | "PENDING" | "FILED";
  /** Every known birth date: the page and all the dossiers. */
  births: readonly Date[];
}

export interface ErasurePlan {
  address: boolean;
  /** Date **and** place of birth. */
  birth: boolean;
  /**
   * A minor: her 18th birthday, the first day the birth may go. It gives the
   * birth date away: never in a log, an audit entry or a command output.
   */
  keepUntil: Date | null;
  waits: WaitReason | null;
}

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
  return null;
}

/**
 * What may be erased on `day` (a Paris day, `toParisDay`). One copy that says
 * minor is enough to keep the birth; without any date, everything goes.
 */
export function erasurePlan(facts: ErasureFacts, day: Date): ErasurePlan {
  const youngest = youngestBirth(facts.births);
  const age = ageOn(youngest, day);
  const keepUntil = youngest && age !== null && age < MAJORITY_AGE ? majorityDay(youngest) : null;
  const waits = waitReason(facts);
  return {
    address: waits === null,
    birth: waits === null && keepUntil === null,
    keepUntil,
    waits,
  };
}

/** The latest birth date, or null. */
export function youngestBirth(births: readonly Date[]): Date | null {
  return births.reduce<Date | null>((max, b) => (max && max >= b ? max : b), null);
}
