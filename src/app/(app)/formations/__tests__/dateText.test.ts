import { expect, it } from "vitest";
import { periodInWords } from "../dateText";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const today = day("2026-12-29");

it.each([
  ["2026-12-12", null, "Samedi 12 décembre"],
  ["2026-12-12", "2026-12-12", "Samedi 12 décembre"],
  ["2027-01-01", null, "Vendredi 1er janvier 2027"],
  ["2026-12-12", "2026-12-13", "Du samedi 12 au dimanche 13 décembre"],
  ["2027-01-12", "2027-01-13", "Du mardi 12 au mercredi 13 janvier 2027"],
  ["2026-11-30", "2026-12-01", "Du lundi 30 novembre au mardi 1er décembre"],
  ["2026-12-31", "2027-01-01", "Du jeudi 31 décembre au vendredi 1er janvier 2027"],
])("%s, %s: %s", (start, end, words) => {
  expect(periodInWords({ startDate: day(start), endDate: end ? day(end) : null }, today)).toBe(
    words,
  );
});
