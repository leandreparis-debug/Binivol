import { SKILL_HELD_BY } from "./skillSql";

interface Skill {
  code: string;
  label: string;
}

/** The trainings that say what she does on the ground, or teaches. A function always does. */
const ON_THE_GROUND: ReadonlySet<string> = new Set([
  ...(SKILL_HELD_BY.PSE ?? []),
  "OPR",
  "FPSE",
  "FPSC",
  "I_GQS",
  "I_IPS",
  "I_IPSEN",
  "ASSIST_FORM",
]);

/** What the ECG adds to a PSE. Not an item of the reference list. */
export const PSE_ON_NETWORK: Skill = { code: "PSE_RESEAU", label: "PSE en réseau" };

/**
 * What she can do, not the courses she followed. `trainings` are those she
 * holds. The same rule as « Peut faire » (part C of lot 13, `personGlance.ts`):
 * once both are merged, keep one.
 */
export function canDo(trainings: readonly Skill[], functions: readonly Skill[]): Skill[] {
  const isPse = ({ code }: Skill) => SKILL_HELD_BY.PSE?.includes(code) === true;
  const pse = trainings.filter(isPse);
  const network = pse.length > 0 && trainings.some((t) => t.code === "ECG");
  return [
    ...pse,
    ...(network ? [PSE_ON_NETWORK] : []),
    ...trainings.filter((t) => ON_THE_GROUND.has(t.code) && !isPse(t)),
    ...functions,
  ].map(({ code, label }) => ({ code, label }));
}
