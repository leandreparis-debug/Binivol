import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadActor } from "@/server/auth/loadActor";
import { comingUp, todayCorrections, todayLines } from "@/server/services/today";
import { parseAlertFilters } from "@/server/services/alerts";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { seedDemo, seedUserEmail } from "./index";

const db = getTestDb();

beforeEach(() => resetDatabase(db));
afterEach(() => {
  vi.useRealTimers();
});

/** The end of a year and the first days of the next: dates « this year » are not past yet. */
it.each(["2026-12-30", "2027-01-01", "2027-01-04"])(
  "on %s, « Aujourd'hui » has something of each usual kind to show",
  async (iso) => {
    // The clock alone: the seed and the services read the day themselves, as in the demo.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${iso}T09:00:00.000Z`) });
    await seedDemo(db);
    const { id } = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
    const topaze = await loadActor(db, id);
    if (!topaze) throw new Error("TOPAZE");
    const { lines, counts, context } = await todayLines(db, topaze);
    const { groups } = await todayCorrections(db, topaze, lines, parseAlertFilters({}));
    expect(counts.overdue).toBeGreaterThan(0);
    // One more may show, by the day of the week: a gear lesson planned this week.
    expect(lines.map((l) => l.kind)).toEqual(
      expect.arrayContaining(["ARRIVAL", "ATTENDANCE", "PAUSE", "POINT", "RESULT", "TODO"]),
    );
    expect(groups.map((g) => g.code)).toEqual(
      expect.arrayContaining(["TRAINING_EXPIRED", "NIVOL_INVALID", "B3_DUE"]),
    );
    expect((await comingUp(db, topaze, undefined, context)).length).toBeGreaterThan(0);
  },
);
