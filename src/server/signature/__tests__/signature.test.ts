// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fakeSignature, makePng } from "@/test/png";
import { checkSignaturePng, checkTypedSignature } from "../png";

describe("drawn and typed signatures", () => {
  it("accepts a real trace", () => {
    expect(checkSignaturePng(fakeSignature()).inked).toBeGreaterThan(150);
  });

  it("refuses an empty trace, a dot, and what is not a PNG", () => {
    expect(() => checkSignaturePng(makePng(300, 100, () => false))).toThrow(/vide/);
    expect(() =>
      checkSignaturePng(makePng(300, 100, (x, y) => x > 100 && x < 110 && y > 40 && y < 50)),
    ).toThrow(/trop courte/);
    expect(() => checkSignaturePng(new Uint8Array([1, 2, 3, 4]))).toThrow(/PNG/);
    expect(() => checkSignaturePng(makePng(2000, 100, () => true))).toThrow(/trop grande/);
  });

  it("a typed signature is the signer's full name, accents and case aside", () => {
    expect(checkTypedSignature("  lucja  nunez-o'brien ", "Łucja Ñúñez-O'Brien")).toBe(
      "lucja nunez-o'brien",
    );
    expect(() => checkTypedSignature("X", "Łucja Ñúñez-O'Brien")).toThrow(/nom complet/);
    expect(() => checkTypedSignature("Jean Exemple", "Łucja Ñúñez-O'Brien")).toThrow(
      /Łucja Ñúñez-O'Brien/,
    );
  });
});
