import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDate } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { isoDay } from "@/lib/todos";
import { getDb } from "@/server/db";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { countingSince, personActivity } from "@/server/services/missionActivity";
import { openFollowUp, personFollowUp, type PersonHeader } from "@/server/services/personProfile";
import { nextAnniversary } from "@/server/statusRules";
import { ActivityFigures, LastMissions } from "../ActivityFigures";
import { B3Dialog, CompleteFollowUpDialog, PlanFollowUpDialog } from "../FollowUpTools";
import { Mono } from "../parts";
import { addMissionHref, canPlanFollowUp, canRecordB3, openPoint } from "../personRights";

/** Last missions shown at first; `?missions=50` shows more. */
const FEW = 10;
const MANY = 50;

/**
 * « Activité »: her missions of the last 12 months, the last ones, then the
 * follow-up points (`#suivi`), planning one, and the B3 check.
 */
export async function ActivityTab({
  actor,
  header,
  facts,
  day,
  missions,
}: {
  actor: Actor;
  header: PersonHeader;
  facts: PersonFacts;
  day: Date;
  /** `?missions=` of the address. */
  missions?: string | undefined;
}) {
  const { person } = header;
  const db = getDb();
  const all = missions === String(MANY);
  const [activity, since, data, planned] = await Promise.all([
    personActivity(db, actor, person.id, { limit: all ? MANY : FEW }, day),
    countingSince(db, actor),
    personFollowUp(db, actor, person.id, facts),
    openFollowUp(db, actor, person.id, facts),
  ]);
  const todayIso = isoDay(day);
  const nextIso = isoDay(nextAnniversary(person.entryDate, day));
  const plan = canPlanFollowUp(actor, person, facts);
  const b3 = canRecordB3(actor, person, facts);
  return (
    <div className="flex flex-col gap-3">
      {activity && (
        <>
          <ActivityFigures
            activity={activity}
            since={since}
            addHref={addMissionHref(actor, person, day)}
          />
          <LastMissions
            missions={activity.missions}
            more={activity.more}
            all={all}
            moreHref={personHref(person.ref, "missions")}
            today={day}
          />
        </>
      )}
      <section id="suivi" aria-label="Suivi" className="flex scroll-mt-4 flex-col gap-3">
        {b3 && (
          <div className="flex flex-wrap gap-2">
            <B3Dialog personId={person.id} today={todayIso} />
          </div>
        )}
        <Card>
          <CardHeader>
            <CardTitle as="h2">Points de suivi</CardTitle>
            {plan && (
              <PlanFollowUpDialog personId={person.id} today={todayIso} open={openPoint(planned)} />
            )}
          </CardHeader>
          <CardContent>
            {data.followUps.length === 0 ? (
              <p className="text-body text-muted">Aucun point de suivi.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {data.followUps.map((f) => (
                  <li key={f.id} className="flex flex-col gap-0.5 py-3">
                    <span className="text-body text-ink">{FOLLOW_UP_KIND_LABELS[f.kind]}</span>
                    <span className="text-small text-ink-2">
                      {f.doneAt ? (
                        <>
                          Fait le <Mono>{formatDate(f.doneAt)}</Mono>
                        </>
                      ) : f.scheduledAt ? (
                        <>
                          Prévu le <Mono>{formatDate(f.scheduledAt)}</Mono>
                        </>
                      ) : (
                        "Date non fixée"
                      )}
                      {f.conductedBy && `, par ${f.conductedBy}`}
                    </span>
                    {!f.doneAt &&
                      !f.cancelledAt &&
                      f.scheduledAt &&
                      f.scheduledAt.getTime() < day.getTime() && (
                        <StatusDot status="expired" label="En retard" />
                      )}
                    {f.cancelledAt && (
                      <span className="text-small text-danger-ink">
                        Annulé{f.cancelReason ? ` : ${f.cancelReason}` : ""}
                      </span>
                    )}
                    {f.summary && <span className="text-small text-ink">{f.summary}</span>}
                    {!f.doneAt && !f.cancelledAt && (
                      <CompleteFollowUpDialog
                        followUpId={f.id}
                        label={FOLLOW_UP_KIND_LABELS[f.kind]}
                        today={todayIso}
                        suggestedNext={nextIso}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
