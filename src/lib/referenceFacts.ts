import type { ReferenceOption } from "@/server/services/trainings";

/** What the list says of an item, in words: validity, prerequisites, the rest. */
export function referenceFacts(item: ReferenceOption): string[] {
  const endOfYear = "jusqu'au 31 décembre";
  const validity =
    item.validityMonths === null
      ? item.expiresEndOfYear
        ? `Valable ${endOfYear}`
        : "Sans échéance"
      : `Valable ${String(item.validityMonths)} mois${item.expiresEndOfYear ? `, ${endOfYear}` : ""}`;
  return [
    validity,
    item.prerequisites.length > 0
      ? `Prérequis : ${item.prerequisites.map((p) => p.code).join(", ")}`
      : null,
    item.forbiddenForMinors ? "Interdit aux mineurs" : null,
    item.managedBy.length > 0 ? `Nommée par ${item.managedBy.join(", ")}` : null,
    item.active ? null : "Inactive",
  ].filter((fact) => fact !== null);
}
