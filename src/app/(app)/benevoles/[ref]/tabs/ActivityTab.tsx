import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDate } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { isoDay } from "@/lib/todos";
import { getDb } from "@/server/db";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { openFollowUp, personFollowUp, type PersonHeader } from "@/server/services/personProfile";
import { nextAnniversary } from "@/server/statusRules";
import { B3Dialog, CompleteFollowUpDialog, PlanFollowUpDialog } from "../FollowUpTools";
import { Mono } from "../parts";
import { canPlanFollowUp, canRecordB3, openPoint } from "../personRights";

/** « Activité »: follow-up points (`#suivi`), planning one, and the B3 check. */
export async function ActivityTab({
  actor,
  header,
  facts,
  day,
}: {
  actor: Actor;
  header: PersonHeader;
  facts: PersonFacts;
  day: Date;
}) {
  const { person } = header;
  const [data, planned] = await Promise.all([
    personFollowUp(getDb(), actor, person.id, facts),
    openFollowUp(getDb(), actor, person.id, facts),
  ]);
  const todayIso = isoDay(day);
  const nextIso = isoDay(nextAnniversary(person.entryDate, day));
  const plan = canPlanFollowUp(actor, person, facts);
  const b3 = canRecordB3(actor, person, facts);
  return (
    <section id="suivi" aria-label="Suivi" className="flex scroll-mt-4 flex-col gap-6">
      {(plan || b3) && (
        <div className="flex flex-wrap gap-2">
          {plan && (
            <PlanFollowUpDialog personId={person.id} today={todayIso} open={openPoint(planned)} />
          )}
          {b3 && <B3Dialog personId={person.id} today={todayIso} />}
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle as="h2">Points de suivi</CardTitle>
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
  );
}
