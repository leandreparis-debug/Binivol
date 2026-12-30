import { describe, expect, it } from "vitest";
import {
  arrivalActivity,
  cohortQuarters,
  median,
  periodMonths,
  recruitmentFunnel,
} from "../aggregates";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");

describe("recruitment funnel", () => {
  it("counts open candidacies per stage and averages the time spent at each stage", () => {
    const funnel = recruitmentFunnel(
      [
        {
          stage: "MEETING",
          createdAt: d("2026-10-01"),
          closedAt: null,
          events: [{ at: d("2026-10-11"), toStage: "MEETING" }],
        },
        {
          stage: "CONFIRMED",
          createdAt: d("2026-10-01"),
          closedAt: null,
          events: [
            { at: d("2026-10-21"), toStage: "MEETING" },
            { at: d("2026-10-31"), toStage: "CONFIRMED" },
          ],
        },
        { stage: "DONE", createdAt: d("2026-01-01"), closedAt: d("2026-03-01"), events: [] },
      ],
      ["FIRST_CONTACT", "MEETING", "CONFIRMED"],
      day,
    );
    expect(funnel).toEqual([
      // 10 and 20 days at first contact (the closed one has no change: not counted).
      { stage: "FIRST_CONTACT", count: 0, averageDays: 15 },
      // 26 days (still there) and 10 days.
      { stage: "MEETING", count: 1, averageDays: 18 },
      { stage: "CONFIRMED", count: 1, averageDays: 6 },
    ]);
  });
});

describe("quarters of arrival", () => {
  it("only those whose 12 months are over, oldest first", () => {
    // The running quarter of a year ago (T4 2025) is not over.
    expect(cohortQuarters(day, 2)).toEqual([
      { key: "2025-T2", label: "T2 2025", start: d("2025-04-01"), end: d("2025-07-01") },
      { key: "2025-T3", label: "T3 2025", start: d("2025-07-01"), end: d("2025-10-01") },
    ]);
  });
});

describe("periods, median and activities", () => {
  const day = new Date("2026-11-06T00:00:00Z");

  it("periods: 12 rolling months, this year, last year", () => {
    const rolling = periodMonths("12mois", day);
    expect(rolling[0]?.start.toISOString().slice(0, 7)).toBe("2025-12");
    expect(rolling[11]?.start.toISOString().slice(0, 7)).toBe("2026-11");
    expect(periodMonths("annee", day)[0]?.start.toISOString().slice(0, 7)).toBe("2026-01");
    expect(periodMonths("precedente", day)[11]?.start.toISOString().slice(0, 7)).toBe("2025-12");
  });

  it("median rounded to the day", () => {
    expect(median([])).toBeNull();
    expect(median([10, 2, 30])).toBe(10);
    expect(median([1, 2, 3, 4])).toBe(3);
  });

  it("activity: first training perimeter, then the wished activities, then « autre »", () => {
    expect(arrivalActivity({ firstTrainingPerimeters: ["LASER"], wishedActivities: [] })).toBe(
      "urgence",
    );
    expect(
      arrivalActivity({ firstTrainingPerimeters: [], wishedActivities: ["Postes de secours"] }),
    ).toBe("secours");
    expect(arrivalActivity({ firstTrainingPerimeters: [], wishedActivities: ["Logistique"] })).toBe(
      "autre",
    );
  });

  it.each([
    ["secours", ["Secourisme (postes de secours)", "Secourisme", "Secours"]],
    ["urgence", ["Urgence et réponse aux crises", "Urgence et crises", "Urgence"]],
    ["formation", ["Formation grand public", "Formation du public", "Formation"]],
    ["autre", ["Logistique", "Communication", "Autre"]],
  ])("counts the labels of every version of the dossier together: %s", (expected, labels) => {
    for (const label of labels) {
      expect(arrivalActivity({ firstTrainingPerimeters: [], wishedActivities: [label] })).toBe(
        expected,
      );
    }
  });
});
