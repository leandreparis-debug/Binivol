import Link from "next/link";
import { personDisplayName } from "@/components/person/PersonName";
import { Chip } from "@/components/ui/Chip";
import { StatusDot } from "@/components/ui/StatusDot";
import { cn } from "@/lib/cn";
import { formatDate, formatLongDate } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { isoDay } from "@/lib/todos";
import { getDb } from "@/server/db";
import type { CoreModule } from "@/server/personGlance";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { personActivity } from "@/server/services/missionActivity";
import { personGlance, type PersonGlance } from "@/server/services/personGlance";
import type { PersonHeader } from "@/server/services/personProfile";
import { traineePage } from "@/server/services/trainees";
import { yearlyChecks } from "@/server/services/yearlyChecks";
import { nextAnniversary } from "@/server/statusRules";
import { traineeHref } from "../../../parcours/stagiaires/query";
import { pseToCheck } from "../../../parcours/traineeText";
import { ActivitySummary } from "../ActivityFigures";
import { CompleteFollowUpDialog, PlanFollowUpDialog } from "../FollowUpTools";
import { DetailLink, Section } from "../parts";
import { canPlanFollowUp, openPoint } from "../personRights";
import { PersonTodos } from "../PersonTodos";
import { ToHandle } from "../ToHandle";
import { YearlyChecksCard } from "../YearlyChecks";

const CORE_STATES: Record<
  CoreModule["state"],
  { text: (day: string | null) => string; bar: string }
> = {
  HELD: { text: () => "acquis", bar: "bg-action" },
  PLANNED: { text: (day) => (day ? `prévu le ${day}` : "prévu"), bar: "bg-warn" },
  AWAITED: {
    text: (day) => (day ? `prévu le ${day}, résultat attendu` : "résultat attendu"),
    bar: "bg-warn",
  },
  EXPIRED: { text: () => "à repasser", bar: "bg-danger-soft" },
  MISSING: { text: () => "à passer", bar: "bg-hatch-track" },
};

/** `trackHref`: her page among the trainees, when she is one. */
function CoreCard({ core, trackHref }: { core: CoreModule[]; trackHref: string | null }) {
  if (core.length === 0) return null;
  const held = core.filter((m) => m.state === "HELD").length;
  return (
    <Section
      title="Tronc commun"
      aside={
        <span className="text-small leading-[26px]">
          {held} sur {core.length}
        </span>
      }
    >
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-x-2 gap-y-4">
        {core.map(({ code, state, date }) => (
          <li key={code} className="flex min-w-0 flex-col text-small">
            <span
              aria-hidden="true"
              className={cn("mb-2 h-3 rounded-bar border border-ink", CORE_STATES[state].bar)}
            />
            <span className="font-semibold wrap-anywhere">{code}</span>{" "}
            <span>{CORE_STATES[state].text(date && formatDate(date))}</span>
          </li>
        ))}
      </ul>
      {trackHref && (
        <Link
          href={trackHref}
          className="mt-3 -mb-2 inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring"
        >
          Voir son parcours
        </Link>
      )}
    </Section>
  );
}

function FollowUpCard({
  followUp,
  personId,
  plan,
  complete,
  day,
  nextIso,
}: {
  followUp: PersonGlance["followUp"];
  personId: string;
  plan: boolean;
  complete: boolean;
  day: Date;
  nextIso: string;
}) {
  const today = isoDay(day);
  if (!followUp) {
    return (
      <Section title="Suivi" tabIndex={-1} data-focus-after="" className="focus-ring">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>Aucun point prévu.</p>
          {plan && <PlanFollowUpDialog personId={personId} today={today} open={openPoint(null)} />}
        </div>
      </Section>
    );
  }
  const { id, kind, date } = followUp;
  return (
    <Section title="Suivi" tabIndex={-1} data-focus-after="" className="focus-ring">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="font-semibold">{date ? formatLongDate(date) : "Date non fixée"}</p>
          <p className="text-small">{FOLLOW_UP_KIND_LABELS[kind]}</p>
          {date && date < day && <StatusDot status="expired" label="En retard" />}
        </div>
        {complete && (
          <span className="shrink-0">
            <CompleteFollowUpDialog
              short
              followUpId={id}
              label={FOLLOW_UP_KIND_LABELS[kind]}
              today={today}
              suggestedNext={nextIso}
            />
          </span>
        )}
      </div>
    </Section>
  );
}

/** « Aperçu »: what to handle, what she can do, her modules, missions, next point, boxes of the year and tasks. */
export async function OverviewTab({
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
  const db = getDb();
  const tickYear = can(actor, "b3.manage", { person: facts }).allowed && header.permissions.update;
  const [glance, activity, track, checks] = await Promise.all([
    personGlance(db, actor, person.id, facts, day),
    personActivity(db, actor, person.id, { limit: 1 }, day),
    can(actor, "trainee.manage", { person: facts }).allowed
      ? traineePage(db, actor, person.id, facts, day)
      : null,
    tickYear ? yearlyChecks(db, actor, person.id, facts, day) : null,
  ]);
  const complete = can(actor, "followUp.manage", { person: facts }).allowed;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 xl:grid-cols-2 xl:items-start">
        <div className="flex min-w-0 flex-col gap-3">
          <ToHandle
            actor={actor}
            person={{ ...person, name: personDisplayName(person) }}
            items={glance.items}
            followUp={glance.followUp}
            day={day}
            pseToCheck={track && pseToCheck(track.steps)}
            can={{
              train: can(actor, "training.write", { person: facts }).allowed,
              completeFollowUp: complete,
              recordB3: tickYear,
            }}
          />
          <Section
            title="Peut faire"
            aside={
              <DetailLink
                href={personHref(person.ref, "formations")}
                label="Détail des formations et des fonctions"
              />
            }
          >
            {glance.canDo.length === 0 ? (
              <p>Aucune formation valide, aucune fonction.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {glance.canDo.map((name) => (
                  <li key={name}>
                    <Chip className="h-auto min-h-7 whitespace-normal">{name}</Chip>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <CoreCard core={glance.core} trackHref={track && traineeHref(person.ref)} />
          {activity && (
            <ActivitySummary activity={activity} href={personHref(person.ref, "activite")} />
          )}
          <FollowUpCard
            followUp={glance.followUp}
            personId={person.id}
            plan={canPlanFollowUp(actor, person, facts)}
            complete={complete}
            day={day}
            nextIso={isoDay(nextAnniversary(person.entryDate, day))}
          />
          {checks && <YearlyChecksCard personId={person.id} checks={checks} />}
        </div>
      </div>
      <PersonTodos actor={actor} personId={person.id} personRef={person.ref} />
    </div>
  );
}
