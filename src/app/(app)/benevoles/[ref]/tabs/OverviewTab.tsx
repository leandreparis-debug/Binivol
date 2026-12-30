import Link from "next/link";
import { Fragment } from "react";
import { personDisplayName } from "@/components/person/PersonName";
import { Chip } from "@/components/ui/Chip";
import { StatusDot } from "@/components/ui/StatusDot";
import { cn } from "@/lib/cn";
import { formatDate, formatLongDate } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { skillLabel } from "@/lib/skillLabel";
import { isoDay } from "@/lib/todos";
import { getDb } from "@/server/db";
import type { CoreModule, HandleItem } from "@/server/personGlance";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { personActivity } from "@/server/services/missionActivity";
import { personGlance, type PersonGlance } from "@/server/services/personGlance";
import type { PersonHeader } from "@/server/services/personProfile";
import { traineePage } from "@/server/services/trainees";
import { trainingDates } from "@/server/services/trainingDates";
import { yearlyChecks } from "@/server/services/yearlyChecks";
import { nextAnniversary } from "@/server/statusRules";
import { knownDates, needReasonText } from "../../../formations/dateText";
import { RegisterPersonDialog } from "../../../formations/RegisterPersonDialog";
import { traineeHref } from "../../../parcours/stagiaires/query";
import { pseToCheck } from "../../../parcours/traineeText";
import { ActivitySummary } from "../ActivityFigures";
import { CompleteFollowUpDialog, PlanFollowUpDialog } from "../FollowUpTools";
import { DetailLink, Section } from "../parts";
import { addMissionHref, canPlanFollowUp, openPoint } from "../personRights";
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

/**
 * A common core: « Tronc commun », then « Tronc commun PSE ». `trackHref`: her
 * page among the trainees, when she is one. `tools`: what else is known and a
 * button, by code; the focus comes back to the card once the button is gone.
 */
function CoreCard({
  title,
  core,
  trackHref = null,
  tools,
}: {
  title: string;
  core: CoreModule[];
  trackHref?: string | null;
  tools?: ReadonlyMap<string, React.ReactNode>;
}) {
  if (core.length === 0) return null;
  const held = core.filter((m) => m.state === "HELD").length;
  return (
    <Section
      title={title}
      {...(tools && { tabIndex: -1, "data-focus-after": "", className: "focus-ring" })}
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
            {tools?.has(code) && <span className="mt-2">{tools.get(code)}</span>}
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

type ToRegister = Extract<HandleItem, { kind: "REGISTER" }>;

/** Asked for by the PSE: told by the card of its common core, an open request included. */
const askedByPse = (i: HandleItem): i is ToRegister =>
  i.kind === "REGISTER" && i.reasons.some((r) => r.kind === "COMPANION");

/** « Tronc commun PSE »: under each module to do, any other reason, then « Inscrire ». */
async function CompanionCards({
  actor,
  person,
  companions,
  items,
  day,
  train,
}: {
  actor: Actor;
  person: { id: string; name: string };
  companions: PersonGlance["companions"];
  items: ToRegister[];
  day: Date;
  train: boolean;
}) {
  const upcoming =
    train && items.length > 0 ? (await trainingDates(getDb(), actor, day)).upcoming : [];
  const tools = new Map(
    items.map(({ code, label, referenceId, reasons }) => [
      code,
      <Fragment key={code}>
        {reasons
          .filter((r) => r.kind !== "COMPANION")
          .map((r) => (
            <span key={r.kind} className="mb-2 block wrap-anywhere">
              {needReasonText(r)}
            </span>
          ))}
        {train && (
          <RegisterPersonDialog
            personId={person.id}
            name={person.name}
            training={{ referenceId, code: skillLabel(code, label), label }}
            dates={knownDates(upcoming, referenceId, day)}
          />
        )}
      </Fragment>,
    ]),
  );
  return companions.map(({ of, modules }) => (
    <CoreCard key={of} title={`Tronc commun ${of}`} core={modules} tools={tools} />
  ));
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
  const train = can(actor, "training.write", { person: facts }).allowed;
  const byPse = glance.items.filter(askedByPse);
  const named = { ...person, name: personDisplayName(person) };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 xl:grid-cols-2 xl:items-start">
        <div className="flex min-w-0 flex-col gap-3">
          <ToHandle
            actor={actor}
            person={named}
            items={glance.items.filter((i) => !askedByPse(i))}
            pseCoreLeft={byPse.length > 0}
            followUp={glance.followUp}
            day={day}
            pseToCheck={track && pseToCheck(track.steps)}
            can={{
              train,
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
              <p>Rien pour l&apos;instant.</p>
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
          <CoreCard
            title="Tronc commun"
            core={glance.core}
            trackHref={track && traineeHref(person.ref)}
          />
          <CompanionCards
            actor={actor}
            person={named}
            companions={glance.companions}
            items={byPse}
            day={day}
            train={train}
          />
          {activity && (
            <ActivitySummary
              activity={activity}
              href={personHref(person.ref, "activite")}
              addHref={addMissionHref(actor, person, day)}
            />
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
