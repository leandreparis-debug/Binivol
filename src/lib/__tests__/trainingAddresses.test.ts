import { expect, it } from "vitest";
import { type DatesQuery, dateKey, formationsHref, parseDatesQuery } from "../trainingAddresses";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

it("the key of a date: its own, or its training and day while it has no page", () => {
  const date = { sessionId: "sess1", referenceId: "ref_pse", startDate: day("2026-11-21") };
  expect(dateKey(date)).toBe("sess1");
  expect(dateKey({ ...date, sessionId: null })).toBe("ref_pse_2026-11-21");
});

it.each<[Partial<DatesQuery>, string]>([
  [{}, "/formations"],
  [{ date: "sess1" }, "/formations?date=sess1"],
  [{ view: "toEnter" }, "/formations?voir=resultats"],
  [{ view: "upcoming", date: "sess1" }, "/formations?voir=a-venir&date=sess1"],
  [{ recent: true, date: "sess1" }, "/formations?inscriptions=recentes&date=sess1"],
])("writes and reads %j", (query, address) => {
  expect(formationsHref(query)).toBe(address);
  expect(parseDatesQuery(Object.fromEntries(new URL(address, "http://x").searchParams))).toEqual({
    view: null,
    date: null,
    recent: false,
    ...query,
  });
});

it("ignores what it does not know, and takes the first of several values", () => {
  expect(parseDatesQuery({ voir: "tout", date: "x'; --", inscriptions: "1" })).toEqual({
    view: null,
    date: null,
    recent: false,
  });
  expect(parseDatesQuery({ date: ["a1", "b2"] }).date).toBe("a1");
});
