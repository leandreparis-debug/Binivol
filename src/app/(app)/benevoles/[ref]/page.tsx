import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { personDisplayName } from "@/components/person/PersonName";
import { TabNav } from "@/components/person/TabNav";
import { toParisDay } from "@/lib/dates";
import { canJoinMission } from "@/lib/missions";
import { oldTabPlace, personHref, type PersonTab } from "@/lib/personTabs";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import {
  lookupPerson,
  openFollowUp,
  personHeader,
  personReducedHeader,
  type PersonHeader as Header,
} from "@/server/services/personProfile";
import { appointableFunctions, referenceOptions } from "@/server/services/trainings";
import { ActionsMenu } from "./ActionsMenu";
import { PersonHeader, ReducedPersonHeader } from "./PersonHeader";
import { canPlanFollowUp, canRecordB3, openPoint } from "./personRights";
import { ActivityTab } from "./tabs/ActivityTab";
import { DossierTab } from "./tabs/DossierTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { TrainingsTab } from "./tabs/TrainingsTab";

export const metadata: Metadata = { title: "Fiche bénévole" };

type Params = Promise<{ ref: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TAB_LABELS: Record<PersonTab, string> = {
  apercu: "Aperçu",
  formations: "Formations",
  activite: "Activité",
  dossier: "Dossier",
};

function allowedTabs({ permissions }: Header): PersonTab[] {
  return [
    "apercu",
    ...(permissions.readTrainings ? (["formations"] as const) : []),
    ...(permissions.readFollowUp ? (["activite"] as const) : []),
    "dossier",
  ];
}

/** « Toutes les actions », with what its forms need. */
async function Actions({
  actor,
  header,
  facts,
  day,
}: {
  actor: Actor;
  header: Header;
  facts: PersonFacts;
  day: Date;
}) {
  const { person, permissions } = header;
  const db = getDb();
  const allowed = (action: Parameters<typeof can>[1]) =>
    can(actor, action, { person: facts }).allowed;
  const planFollowUp = canPlanFollowUp(actor, person, facts);
  const [trainings, functions, open] = await Promise.all([
    referenceOptions(db, { kind: "TRAINING" }),
    appointableFunctions(db, actor, facts),
    planFollowUp ? openFollowUp(db, actor, person.id, facts) : null,
  ]);
  const option = (o: { id: string; code: string; label: string }) => ({
    id: o.id,
    code: o.code,
    label: o.label,
  });
  return (
    <ActionsMenu
      person={{
        id: person.id,
        ref: person.ref,
        name: personDisplayName(person),
        status: person.status,
        nivol: person.nivol,
        legacyImport: header.legacyImport,
        identity: {
          civility: person.civility,
          firstName: person.firstName,
          lastName: person.lastName,
          birthName: person.birthName,
          usageName: person.usageName,
          email: person.email,
          phone: person.phone,
          proEmail: person.proEmail,
          proPhone: person.proPhone,
          profession: person.profession,
          sector: person.sector,
          company: person.company,
          notes: person.notes,
          greetingOptOut: person.greetingOptOut,
        },
      }}
      today={isoDay(day)}
      trainings={trainings.map(option)}
      functions={functions.map(option)}
      openFollowUp={openPoint(open)}
      can={{
        addTraining: allowed("training.write"),
        addWish: allowed("trainingWish.manage"),
        joinMission:
          can(actor, "mission.manage").allowed &&
          canJoinMission({ ...person, archived: person.archivedAt !== null }, day),
        planFollowUp,
        writeJournal: allowed("journal.write"),
        update: permissions.update,
        changeStatus: permissions.changeStatus && person.status !== "CANDIDATE",
        returnFormer:
          !permissions.changeStatus && permissions.returnFormer && person.status === "LEFT",
        recordB3: canRecordB3(actor, person, facts),
        correctNivol: permissions.correctNivol,
        gdprExport: permissions.gdprExport,
      }}
    />
  );
}

/**
 * Person page. 404 for an unknown person or one the actor cannot even see
 * in the directory; 403 when visible but out of scope. The address of a former
 * tab is redirected after these checks. Only the active tab is loaded.
 * Nothing sensitive is rendered here.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const actor = await requirePageAccess("person.directory.read");
  const { ref } = await params;
  const lookup = await lookupPerson(getDb(), actor, ref);
  if (lookup.status === "notFound") notFound();
  if (lookup.status === "forbidden") forbidden();
  const { facts } = lookup;
  const day = toParisDay();
  if (lookup.access === "trainings") {
    // `training.read` alone: header reduced to the directory fields, Formations tab only.
    const { person, alertDays, ...rest } = await personReducedHeader(
      getDb(),
      actor,
      lookup.personId,
      facts,
    );
    return (
      <>
        <ReducedPersonHeader header={{ person, alertDays, ...rest }} />
        <div className="mb-6">
          <TabNav
            tabs={[
              {
                key: "formations",
                label: TAB_LABELS.formations,
                href: personHref(person.ref, "formations"),
              },
            ]}
            active="formations"
            label="Sections de la fiche"
          />
        </div>
        <TrainingsTab actor={actor} person={person} alertDays={alertDays} facts={facts} day={day} />
      </>
    );
  }
  const header = await personHeader(getDb(), actor, lookup.personId, facts, day);
  const { person } = header;
  const { onglet, voir } = await searchParams;
  const old = typeof onglet === "string" ? oldTabPlace(onglet) : null;
  if (old) redirect(personHref(person.ref, old));

  const tabs = allowedTabs(header);
  const candidate = person.status === "CANDIDATE";
  // A candidate's page opens on her application, first block of « Dossier ».
  const active = tabs.find((tab) => tab === onglet) ?? (candidate ? "dossier" : "apercu");
  const props = { actor, header, facts, day };
  return (
    <>
      <BackLink href="/benevoles">Annuaire</BackLink>
      <div className="grid grid-cols-1 gap-5 lg:mt-2 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] lg:items-start lg:gap-7">
        <PersonHeader header={header} day={day}>
          <Actions {...props} />
        </PersonHeader>
        <div className="flex min-w-0 flex-col gap-5">
          <TabNav
            tabs={tabs.map((tab) => ({
              key: tab,
              label: TAB_LABELS[tab],
              // The arrival of a candidate stays open once she is a volunteer.
              href: personHref(person.ref, tab === "dossier" && candidate ? "arrivee" : tab),
            }))}
            active={active}
            label="Sections de la fiche"
          />
          {active === "apercu" && <OverviewTab actor={actor} header={header} day={day} />}
          {active === "formations" && (
            <TrainingsTab
              actor={actor}
              person={person}
              alertDays={header.alertDays}
              full={header}
              facts={facts}
              day={day}
            />
          )}
          {active === "activite" && <ActivityTab {...props} />}
          {active === "dossier" && (
            <DossierTab {...props} voir={typeof voir === "string" ? voir : undefined} />
          )}
        </div>
      </div>
    </>
  );
}
