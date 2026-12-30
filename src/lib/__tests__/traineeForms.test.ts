import { expect, it } from "vitest";
import { gearSchema } from "../traineeForms";

const seen = { state: "PLANNED", on: "2026-11-10" };
const seenRead = { state: "PLANNED", on: new Date("2026-11-10T00:00:00.000Z") };

it("a gear step has its day, except when it is cleared", () => {
  const on = new Date("2026-11-20T00:00:00.000Z");
  for (const step of ["PLANNED", "DONE"] as const)
    expect(gearSchema.parse({ personId: "p1", step, on: "2026-11-20", seen })).toEqual({
      personId: "p1",
      step,
      on,
      seen: seenRead,
    });
  expect(gearSchema.parse({ personId: "p1", step: "CLEARED", seen })).toEqual({
    personId: "p1",
    step: "CLEARED",
    seen: seenRead,
  });
  const refused = gearSchema.safeParse({ personId: "p1", step: "DONE", on: "", seen });
  expect(refused.error?.issues[0]).toMatchObject({ path: ["on"], message: "Date invalide." });
});

it("a gear step says what the window showed", () => {
  const nothing = { state: "MISSING", on: null };
  expect(gearSchema.parse({ personId: "p1", step: "CLEARED", seen: nothing }).seen).toEqual(
    nothing,
  );
  expect(gearSchema.safeParse({ personId: "p1", step: "CLEARED" }).success).toBe(false);
});
