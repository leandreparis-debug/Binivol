import { describe, expect, it } from "vitest";
import {
  editDateSchema,
  groupEntrySchema,
  matrixCellSchema,
  recordUpdateSchema,
  resultsSchema,
  validateTrainingSchema,
} from "@/lib/trainingForms";
import { MATRIX_TONE, matrixCell } from "@/lib/matrix";

describe("recordUpdateSchema (a line edited from the matrix)", () => {
  const seen = { seenResult: "REGISTERED", seenDate: null };
  it("parses a result and a calendar day", () => {
    const input = { id: "r1", result: "PASSED", date: "2026-10-01", ...seen };
    expect(recordUpdateSchema.parse(input)).toEqual({
      id: "r1",
      result: "PASSED",
      date: new Date("2026-10-01T00:00:00.000Z"),
      seenResult: "REGISTERED",
      seenDate: null,
    });
  });

  it("keeps the date when the field is left empty", () => {
    expect(
      recordUpdateSchema.parse({ id: "r1", result: "FAILED", date: "", ...seen }).date,
    ).toBeNull();
  });

  it("refuses an unknown result and a malformed date", () => {
    expect(recordUpdateSchema.safeParse({ id: "r1", result: "CANCELLED", ...seen }).success).toBe(
      false,
    );
    expect(
      recordUpdateSchema.safeParse({ id: "r1", result: "PASSED", date: "01/10/2026", ...seen })
        .success,
    ).toBe(false);
  });
});

describe("what the page displayed is always sent", () => {
  const day = "2026-10-01";
  const seen = { startDate: day, endDate: null, place: " Salle ", pegassUrl: null };

  it("refuses a form that forgets it", () => {
    const forgotten = [
      editDateSchema.safeParse({ id: "s", startDate: day }),
      editDateSchema.safeParse({ id: "s", startDate: day, seen: { startDate: day } }),
      resultsSchema.safeParse({ lines: [{ id: "r", seenDate: null }], result: "PASSED" }),
      resultsSchema.safeParse({ lines: [{ id: "r", seenResult: "PASSED" }], result: "PASSED" }),
      recordUpdateSchema.safeParse({ id: "r", result: "PASSED", seenDate: null }),
      recordUpdateSchema.safeParse({ id: "r", result: "PASSED", seenResult: "PASSED" }),
      validateTrainingSchema.safeParse({ id: "r", outcome: "PASSED", date: day }),
      validateTrainingSchema.safeParse({ id: "r", outcome: "FAILED" }),
      validateTrainingSchema.safeParse({ id: "r", outcome: "ABSENT", seenDate: "" }),
    ];
    expect(forgotten.map((r) => r.success)).toEqual(forgotten.map(() => false));
  });

  it("keeps it as it was displayed", () => {
    const date = new Date("2026-10-01T00:00:00.000Z");
    expect(editDateSchema.parse({ id: "s", startDate: day, seen }).seen).toEqual({
      ...seen,
      startDate: date,
    });
    expect(
      validateTrainingSchema.parse({ id: "r", outcome: "ABSENT", seenDate: day }).seenDate,
    ).toEqual(date);
    expect(
      resultsSchema.parse({
        lines: [{ id: "r", seenResult: "ABSENT", seenDate: day }],
        result: "PASSED",
      }).lines,
    ).toEqual([{ id: "r", seenResult: "ABSENT", seenDate: date }]);
  });
});

describe("groupEntrySchema", () => {
  const input = { referenceId: "t1", result: "REGISTERED", personIds: ["p1"], date: "" };

  it("wants the day displayed with a known date, and only then", () => {
    expect(groupEntrySchema.safeParse(input).success).toBe(true);
    expect(groupEntrySchema.safeParse({ ...input, sessionId: "s1" }).success).toBe(false);
    expect(
      groupEntrySchema.safeParse({ ...input, sessionId: "s1", seenDate: "2027-01-12" }).success,
    ).toBe(true);
  });
});

describe("matrixCellSchema", () => {
  it("requires a person and a training", () => {
    expect(matrixCellSchema.safeParse({ personId: "p", referenceId: "t" }).success).toBe(true);
    expect(matrixCellSchema.safeParse({ personId: "", referenceId: "t" }).success).toBe(false);
  });
});

describe("matrix tones", () => {
  it("has classes for every tone a cell can take", () => {
    const tone = matrixCell({ status: "EXPIRED", expiresAt: null }, "PSE").tone;
    expect(MATRIX_TONE[tone]).toContain("danger");
  });
});

it("the cell of a skill held through another training: « le PSE2 », « la FCFPSE »", () => {
  const cell = (code: string, via: string) =>
    matrixCell({ status: "VALID", expiresAt: null, via }, code).label;
  expect(cell("PSE", "PSE2")).toBe("PSE : valide, par le PSE2");
  expect(cell("FCPSE", "FCFPSE")).toBe("FCPSE : valide, par la FCFPSE");
});
