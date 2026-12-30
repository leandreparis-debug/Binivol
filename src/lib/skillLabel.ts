/**
 * How a skill reads on screen. Short codes are the words of the volunteers
 * (PSE, PSC, TCAU); a code with an underscore (CHEF_PAPS) is not a word, its
 * label is shown instead. Pure and client-safe.
 */

interface Skill {
  code: string;
  label: string;
}

/** One skill alone. The remark in brackets at the end of a label is left out. */
export function skillLabel(code: string, label: string): string {
  if (!code.includes("_")) return code;
  return label.replace(/\s*\([^()]*\)\s*$/, "") || label;
}

/** Text of each skill by code, all different: the code is added to two that read the same. */
export function skillLabels(skills: readonly Skill[]): Record<string, string> {
  const texts = skills.map((s) => skillLabel(s.code, s.label));
  const times = Map.groupBy(texts, (text) => text.toLowerCase());
  return Object.fromEntries(
    skills.map(({ code }, i) => {
      const text = texts[i] ?? code;
      const alone = times.get(text.toLowerCase())?.length === 1;
      return [code, alone ? text : `${text} (${code})`];
    }),
  );
}

/** « le PSE2 », « la FCFPSE »: a yearly course is feminine, a PSE is not. */
export const withArticle = (code: string): string =>
  `${code.startsWith("FC") ? "la" : "le"} ${code}`;
