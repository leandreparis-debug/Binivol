import { describe, expect, it } from "vitest";
import type { MissionType } from "@/generated/prisma/enums";
import { ARRIVAL_PERIODS } from "@/server/dashboard/aggregates";
import {
  periodRange,
  rangeMonths,
  tallyByMonth,
  tallyLines,
  type DoneLine,
} from "@/server/services/missionActivity";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");

let count = 0;
/** One person present at a mission of her own, unless told otherwise. */
const line = (date: string, over: Partial<DoneLine> = {}): DoneLine => {
  count += 1;
  return {
    missionId: `m${String(count)}`,
    personId: `p${String(count)}`,
    type: "POSTE",
    date: day(date),
    minutes: 480,
    role: "VOLUNTEER",
    ...over,
  };
};
const byMonth = (lines: DoneLine[], range: { from: Date; to: Date }, today = TODAY) =>
  Object.fromEntries(
    tallyByMonth(lines, range, today)
      .filter((m) => m.missions > 0)
      .map((m) => [m.month, m.missions]),
  );

describe("periodRange", () => {
  it("the period starts on the 1st, 11 months back", () => {
    expect(periodRange("12mois", TODAY)).toEqual({
      from: day("2025-12-01"),
      to: day("2026-11-07"),
    });
    // From the 31st, no month is skipped.
    expect(periodRange("12mois", day("2026-08-31"))).toEqual({
      from: day("2025-09-01"),
      to: day("2026-09-01"),
    });
  });

  it("this year stops today, last year is whole", () => {
    expect(periodRange("annee", TODAY)).toEqual({ from: day("2026-01-01"), to: day("2026-11-07") });
    expect(periodRange("precedente", TODAY)).toEqual({
      from: day("2025-01-01"),
      to: day("2026-01-01"),
    });
    expect(periodRange("annee", day("2026-12-31")).to).toEqual(day("2027-01-01"));
  });
});

describe("rangeMonths", () => {
  it("cuts the range into months, clipped at both ends, with the labels of the other charts", () => {
    const months = rangeMonths({ from: day("2026-09-10"), to: day("2026-11-07") }, TODAY);
    expect(months).toEqual([
      {
        month: "2026-09",
        label: "sept. 2026",
        range: { from: day("2026-09-10"), to: day("2026-10-01") },
        current: false,
      },
      {
        month: "2026-10",
        label: "oct. 2026",
        range: { from: day("2026-10-01"), to: day("2026-11-01") },
        current: false,
      },
      {
        month: "2026-11",
        label: "nov. 2026",
        range: { from: day("2026-11-01"), to: day("2026-11-07") },
        current: true,
      },
    ]);
    expect(rangeMonths(periodRange("12mois", TODAY), TODAY).map((m) => m.label)).toEqual([
      "déc. 2025",
      "janv. 2026",
      "févr. 2026",
      "mars 2026",
      "avr. 2026",
      "mai 2026",
      "juin 2026",
      "juil. 2026",
      "août 2026",
      "sept. 2026",
      "oct. 2026",
      "nov. 2026",
    ]);
  });

  it("gives 12 months for the last 12, those so far for this year, no current one last year", () => {
    const months = (period: (typeof ARRIVAL_PERIODS)[number]) =>
      rangeMonths(periodRange(period, TODAY), TODAY);
    expect(ARRIVAL_PERIODS.map((p) => months(p).length)).toEqual([12, 11, 12]);
    expect(ARRIVAL_PERIODS.map((p) => months(p).filter((m) => m.current).length)).toEqual([
      1, 1, 0,
    ]);
    expect(rangeMonths({ from: TODAY, to: TODAY }, TODAY)).toEqual([]);
  });
});

describe("tallies", () => {
  it("a mission on the first day counts, one on the day after the end does not", () => {
    const range = periodRange("12mois", TODAY);
    const lines = ["2025-11-30", "2025-12-01", "2026-11-06", "2026-11-07"].map((d) => line(d));
    expect(byMonth(lines, range)).toEqual({ "2025-12": 1, "2026-11": 1 });
  });

  it("31/12 and 01/01 fall in different years", () => {
    const lines = [line("2025-12-31"), line("2026-01-01")];
    expect(byMonth(lines, periodRange("precedente", TODAY))).toEqual({ "2025-12": 1 });
    expect(byMonth(lines, periodRange("annee", TODAY))).toEqual({ "2026-01": 1 });
  });

  it("29/02 and the end of a month keep their month", () => {
    const today = day("2028-03-31");
    const lines = ["2028-01-31", "2028-02-29", "2028-03-01", "2028-03-31"].map((d) => line(d));
    expect(byMonth(lines, periodRange("annee", today), today)).toEqual({
      "2028-01": 1,
      "2028-02": 1,
      "2028-03": 2,
    });
  });

  it("the months add up to the total, empty months included", () => {
    const types: MissionType[] = ["POSTE", "RESEAU", "URGENCE", "AUTRE"];
    const lines = types.flatMap((type, i) => [
      line("2026-02-10", { type, missionId: `feb-${type}` }),
      line("2026-02-10", { type, missionId: `feb-${type}`, minutes: 60 }),
      line(`2026-1${String(i % 2)}-01`, { type, minutes: 100 + i }),
    ]);
    const months = tallyByMonth(lines, periodRange("12mois", TODAY), TODAY);
    const total = tallyLines(lines);
    expect(months).toHaveLength(12);
    const sum = (pick: (m: (typeof months)[number]) => number) =>
      months.reduce((s, m) => s + pick(m), 0);
    expect(sum((m) => m.missions)).toBe(total.missions);
    expect(sum((m) => m.minutes)).toBe(total.minutes);
    for (const type of types) {
      expect(sum((m) => m.byType[type])).toBe(total.byType[type]);
      expect(sum((m) => m.minutesByType[type])).toBe(total.minutesByType[type]);
    }
    expect(months[0]).toEqual({
      month: "2025-12",
      label: "déc. 2025",
      current: false,
      ...tallyLines([]),
    });
  });

  it("one mission with 4 people is 1 mission and 4 times the hours", () => {
    const four = Array.from({ length: 4 }, () => line("2026-11-01", { missionId: "same" }));
    expect(tallyLines([...four, line("2026-11-02", { type: "RESEAU", minutes: 90 })])).toEqual({
      missions: 2,
      minutes: 4 * 480 + 90,
      byType: { POSTE: 1, RESEAU: 1, URGENCE: 0, AUTRE: 0 },
      minutesByType: { POSTE: 4 * 480, RESEAU: 90, URGENCE: 0, AUTRE: 0 },
    });
  });
});
