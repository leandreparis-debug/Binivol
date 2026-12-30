import { describe, expect, it } from "vitest";
import { foldPlace, normalizePostalCode, prettyCommune } from "@/lib/geo";

describe("normalizePostalCode", () => {
  it.each([
    ["78000", "78000"],
    ["78 000", "78000"],
    [" 01000 ", "01000"],
    ["1000", "01000"],
    ["7800", "07800"],
    ["780000", null],
    ["78A00", null],
    ["", null],
  ])("%s → %s", (raw, expected) => {
    expect(normalizePostalCode(raw)).toBe(expected);
  });
});

describe("communes", () => {
  it("writes La Poste's capitals as a readable name", () => {
    expect(prettyCommune("VERSAILLES")).toBe("Versailles");
    expect(prettyCommune("CLAIREFONTAINE EN YVELINES")).toBe("Clairefontaine en Yvelines");
    expect(prettyCommune("LA CELLE ST CLOUD")).toBe("La Celle St Cloud");
  });

  it("folds accents, hyphens and « St » for searching", () => {
    expect(foldPlace("Saint-Cyr-l'École")).toBe("saint cyr l ecole");
    expect(foldPlace("ST CYR L ECOLE")).toBe("saint cyr l ecole");
    expect(foldPlace("  Le   Chesnay ")).toBe("le chesnay");
  });
});
