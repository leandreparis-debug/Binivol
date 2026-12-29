import { describe, expect, it } from "vitest";
import { b3CheckSchema, completeFollowUpSchema, planFollowUpSchema } from "../followUpForms";

describe("follow-up forms", () => {
  it("parses a point: empty report and next date become null", () => {
    expect(
      completeFollowUpSchema.parse({
        followUpId: "f1",
        doneAt: "2026-11-06",
        summary: " ",
        nextDate: "",
      }),
    ).toEqual({
      followUpId: "f1",
      doneAt: new Date("2026-11-06T00:00:00.000Z"),
      summary: null,
      nextDate: null,
    });
  });

  it("a point done from « Suivi » says the date seen and the kind of the next one", () => {
    const point = { followUpId: "f1", doneAt: "2026-11-06", nextDate: "2027-02-06" };
    expect(
      completeFollowUpSchema.parse({ ...point, nextKind: "OTHER", seenDate: "2026-10-28" }),
    ).toMatchObject({ nextKind: "OTHER", seenDate: new Date("2026-10-28T00:00:00.000Z") });
    // Only the arrival plans a point at 3 months.
    expect(completeFollowUpSchema.safeParse({ ...point, nextKind: "THREE_MONTHS" }).success).toBe(
      false,
    );
  });

  it("refuses a report over 2 000 characters and an unknown B3 outcome", () => {
    expect(
      completeFollowUpSchema.safeParse({
        followUpId: "f1",
        doneAt: "2026-11-06",
        summary: "x".repeat(2001),
      }).success,
    ).toBe(false);
    expect(
      b3CheckSchema.safeParse({ personId: "p", checkedAt: "2026-11-06", status: "OK" }).success,
    ).toBe(false);
  });

  it("parses a planned point: the date seen may be empty, the new one may not", () => {
    expect(planFollowUpSchema.parse({ personId: "p", date: "2026-12-01", seenDate: "" })).toEqual({
      personId: "p",
      date: new Date("2026-12-01T00:00:00.000Z"),
      seenDate: null,
    });
    expect(
      planFollowUpSchema.parse({ personId: "p", date: "2026-12-01", seenDate: "2026-11-20" }),
    ).toMatchObject({ seenDate: new Date("2026-11-20T00:00:00.000Z") });
    expect(planFollowUpSchema.safeParse({ personId: "p", date: "" }).success).toBe(false);
  });
});
