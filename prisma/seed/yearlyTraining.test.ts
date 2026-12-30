import { describe, expect, it } from "vitest";
import { computeExpiresAt, isValidOn } from "../../src/server/reference";
import { doneThisYear } from "./yearlyTraining";

const DAY = 86_400_000;
const FCPSE = { validityMonths: null, expiresEndOfYear: true };
/** Every day of 2027 and of 2028, a leap year. */
const days = Array.from({ length: 365 + 366 }, (_, i) => new Date(Date.UTC(2027, 0, 1) + i * DAY));
const PERSONS = Array.from({ length: 62 }, (_, i) => i + 1);

describe("doneThisYear", () => {
  it("gives a date already past and still valid, whatever the day of the year", () => {
    const wrong = days.flatMap((today) =>
      PERSONS.filter((index) => {
        const date = doneThisYear(today, index);
        return date > today || !isValidOn(computeExpiresAt(FCPSE, date), today);
      }).map((index) => `${today.toISOString().slice(0, 10)} person ${String(index)}`),
    );
    expect(wrong).toEqual([]);
  });

  it("keeps the usual February days once February is over", () => {
    const today = new Date("2026-12-30T00:00:00Z");
    expect([1, 24, 25, 51].map((i) => doneThisYear(today, i).toISOString().slice(0, 10))).toEqual([
      "2026-02-02",
      "2026-02-25",
      "2026-02-01",
      "2026-02-02",
    ]);
  });
});
