const conjunction = new Intl.ListFormat("fr-FR", { type: "conjunction" });

/** « Maé, Sofia et Jules ». */
export const listNames = (names: readonly string[]) => conjunction.format(names);
