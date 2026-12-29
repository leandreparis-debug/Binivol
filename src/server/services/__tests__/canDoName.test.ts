// @vitest-environment node
import { describe, expect, it } from "vitest";
import { canDoName } from "@/server/services/personGlance";

describe("canDoName", () => {
  it.each([
    ["F_CI", "Formation chef d'intervention", "Formation chef d'intervention"],
    ["I_GQS", "Initiateur GQS", "Initiateur GQS"],
    ["PSE", "Premiers secours en équipe", "PSE"],
    ["PSC", "Prévention et secours civiques de niveau 1", "PSC"],
    ["TCAU", "Tronc commun des acteurs de l'urgence (eTCAU)", "TCAU"],
  ])("%s", (code, label, name) => {
    expect(canDoName({ code, label })).toBe(name);
  });
});
