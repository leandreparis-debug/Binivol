import { describe, expect, it } from "vitest";
import { commentBodySchema } from "@/lib/journalForms";

const ZERO_WIDTH_SPACE = "\u200B";
const SOFT_HYPHEN = "\u00AD";

describe("commentBodySchema", () => {
  it.each([
    ["zero-width spaces", ZERO_WIDTH_SPACE.repeat(2)],
    ["soft hyphens", SOFT_HYPHEN],
    ["both, between spaces", `${ZERO_WIDTH_SPACE} \n ${SOFT_HYPHEN}`],
  ])("refuses a text made of %s", (_label, body) => {
    const result = commentBodySchema.safeParse(body);
    expect(result.error?.issues.map((i) => i.message)).toEqual(["Écris un commentaire."]);
  });

  it("gives one message for an empty text", () => {
    const result = commentBodySchema.safeParse("");
    expect(result.error?.issues.map((i) => i.message)).toEqual(["Écris un commentaire."]);
  });

  it("keeps the joiners of an emoji in the text", () => {
    const firefighter = "\u{1F469}\u200D\u{1F692}";
    expect(commentBodySchema.parse(`Bravo ${firefighter}`)).toBe(`Bravo ${firefighter}`);
  });
});
