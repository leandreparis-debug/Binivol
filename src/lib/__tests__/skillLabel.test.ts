import { describe, expect, it } from "vitest";
import { REFERENCE_ITEMS } from "../../../prisma/seed/referenceData";
import { skillLabel, skillLabels } from "../skillLabel";

describe("skillLabel", () => {
  it.each([
    ["PSE", "Premiers secours en équipe", "PSE"],
    ["CI", "Chef d'intervention (fonction)", "CI"],
    ["CHEF_PAPS", "Chef de PAPS", "Chef de PAPS"],
    ["I_IPS", "Initiateur IPS (initiation aux premiers secours)", "Initiateur IPS"],
    ["X_Y", "(à nommer)", "(à nommer)"],
  ])("%s, « %s » reads « %s »", (code, label, text) => {
    expect(skillLabel(code, label)).toBe(text);
  });
});

describe("skillLabels", () => {
  it("names every skill of the reference list without a raw code, all different", () => {
    const names = skillLabels(REFERENCE_ITEMS);
    const texts = Object.values(names);
    expect(texts).toHaveLength(REFERENCE_ITEMS.length);
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts.filter((text) => text.includes("_"))).toEqual([]);
    expect(names).toMatchObject({ CI: "CI", F_CI: "Formation chef d'intervention" });
  });

  it("adds the code to two labels that read the same", () => {
    const names = skillLabels([
      { code: "CH_A", label: "Chauffeur (jour)" },
      { code: "CH_B", label: "chauffeur (nuit)" },
    ]);
    expect(names).toEqual({ CH_A: "Chauffeur (CH_A)", CH_B: "chauffeur (CH_B)" });
  });
});
