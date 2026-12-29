import { expect, it } from "vitest";
import { gearSchema } from "../traineeForms";

it("a gear step has its day, except when it is cleared", () => {
  const on = new Date("2026-11-20T00:00:00.000Z");
  for (const step of ["PLANNED", "DONE"] as const)
    expect(gearSchema.parse({ personId: "p1", step, on: "2026-11-20" })).toEqual({
      personId: "p1",
      step,
      on,
    });
  expect(gearSchema.parse({ personId: "p1", step: "CLEARED" })).toEqual({
    personId: "p1",
    step: "CLEARED",
  });
  const refused = gearSchema.safeParse({ personId: "p1", step: "DONE", on: "" });
  expect(refused.error?.issues[0]).toMatchObject({ path: ["on"], message: "Date invalide." });
});
