import { toParisDay } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { authorize, canSome } from "../policy/can";
import type { Actor } from "../policy/types";
import { visibleSql } from "../policy/visibility";
import { addMonthsUtc } from "../reference";
import { numericSettings } from "../settings";
import { countingSince, lastMissionSql } from "./missionActivity";

/** A point within this many days is « Ce mois »: the person is already in « Points à faire ». */
export const MONTH_DAYS = 31;

export interface CallBackPerson {
  id: string;
  ref: string;
  name: string;
  phone: string | null;
  email: string | null;
  status: "ACTIVE" | "PAUSED";
  pauseUntil: Date | null;
  /** Day of her last mission; null = never. */
  lastMission: Date | null;
  /** Day of her last completed point; null = none. */
  lastFollowUp: Date | null;
  /** Date of her earliest open point, far ahead: the one `planFollowUp` moves. */
  openPoint: Date | null;
}

export interface CallBacks {
  /** `CALL_BACK_MONTHS`. */
  months: number;
  countingSince: Date | null;
  /** First day somebody may be listed; null while no mission is noted. */
  startsOn: Date | null;
  people: CallBackPerson[];
}

/**
 * « À relancer »: present people whose last mission, last completed point and
 * arrival are all more than N months old, or unknown. Left out: somebody with a
 * point overdue or within 31 days, and a pause ending later than that. Nobody
 * before N months of counting: until then, no mission means nothing.
 */
export async function peopleToCallBack(
  db: DbOrTx,
  actor: Actor,
  day: Date = toParisDay(),
): Promise<CallBacks> {
  if (!canSome(actor, "followUp.manage")) authorize(actor, "followUp.manage");
  const [settings, since] = await Promise.all([numericSettings(db), countingSince(db, actor)]);
  const months = settings.callBackMonths;
  const startsOn = since && addMonthsUtc(since, months);
  const result = { months, countingSince: since, startsOn };
  if (!startsOn || day < startsOn) return { ...result, people: [] };

  const limit = addMonthsUtc(day, -months);
  const soon = new Date(day.getTime() + MONTH_DAYS * 86_400_000);
  const visible = visibleSql(actor, "followUp.manage", {
    day,
    newVolunteerMonths: settings.newVolunteerMonths,
  });
  // GREATEST ignores the unknown dates; NULL when all three are.
  const people = await db.$queryRaw<CallBackPerson[]>`
    SELECT id, ref, name, phone, email, status, "pauseUntil", "lastMission", "lastFollowUp",
      "openPoint"
    FROM (
      SELECT p.id, p.ref, p.first_name || ' ' || COALESCE(p.usage_name, p.last_name) AS name,
        p.phone, p.email, p.status::text AS status, p.pause_until AS "pauseUntil",
        p.entry_date, p.first_name, COALESCE(p.usage_name, p.last_name) AS last_name,
        ${lastMissionSql(day)} AS "lastMission",
        (SELECT max(f.done_at) FROM follow_ups f
          WHERE f.person_id = p.id AND f.cancelled_at IS NULL) AS "lastFollowUp",
        (SELECT min(f.scheduled_at) FROM follow_ups f
          WHERE f.person_id = p.id AND f.done_at IS NULL AND f.cancelled_at IS NULL) AS "openPoint"
      FROM persons p
      WHERE ${visible} AND p.archived_at IS NULL
        AND (p.status = 'ACTIVE'::"PersonStatus"
          OR (p.status = 'PAUSED'::"PersonStatus"
            AND (p.pause_until IS NULL OR p.pause_until <= ${soon}::date)))
    ) q
    WHERE ("openPoint" IS NULL OR "openPoint" > ${soon}::date)
      AND COALESCE(GREATEST("lastMission", "lastFollowUp", entry_date) < ${limit}::date, TRUE)
    ORDER BY GREATEST("lastMission", "lastFollowUp", entry_date) ASC NULLS FIRST,
      binivol_normalize(last_name), binivol_normalize(first_name), id`;
  return { ...result, people };
}
