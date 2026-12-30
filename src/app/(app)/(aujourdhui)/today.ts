import { cache } from "react";
import { toParisDay } from "@/lib/dates";
import { requireActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import { todayLines } from "@/server/services/today";

/**
 * The lines of the signed-in account, computed once per request: the layout
 * takes the badge from it, « Ma liste » everything else. `at` says which of two
 * counts is the latest (`TodayBadge`).
 */
export const todayForRequest = cache(async () => {
  const actor = await requireActor();
  const day = toParisDay();
  return { ...(await todayLines(getDb(), actor, day)), day, at: Date.now() };
});
