import Link from "next/link";
import { ContactValue } from "@/components/person/ContactButtons";
import { CopyField } from "@/components/ui/CopyField";
import { defaultFollowUp } from "@/server/candidacy/rules";
import { formatDate } from "@/lib/dates";
import { classifyDeadline } from "@/lib/deadlines";
import { WHOLE_JOURNAL } from "@/lib/journalForms";
import { APTITUDE_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { listPersonDocuments } from "@/server/sensitive";
import { integrationTab } from "@/server/services/candidacies";
import { dossierBlock } from "@/server/services/dossiers";
import { arrivalErasure, sensitiveErasure } from "@/server/services/erasureView";
import { gaiaBlock } from "@/server/services/gaia";
import { personJournal } from "@/server/services/journal";
import { personOverview, type PersonHeader } from "@/server/services/personProfile";
import { timelineOf } from "@/server/timeline";
import { DocumentsPanel } from "../DocumentsPanel";
import { DossierBlock } from "../DossierBlock";
import { EditIdentity } from "../EditIdentity";
import { EmergencyContacts } from "../EmergencyContacts";
import { GaiaBlock } from "../GaiaBlock";
import { IntegrationPanel } from "../IntegrationPanel";
import { JournalCard } from "../JournalCard";
import { Info, Mono, Section, UNKNOWN } from "../parts";
import { personForActions } from "../personForActions";
import { SensitivePanel } from "../SensitivePanel";
import { TimelineView } from "../TimelineView";

interface BlockProps {
  actor: Actor;
  header: PersonHeader;
  facts: PersonFacts;
  day: Date;
}

function yesNo(value: boolean | null) {
  if (value === null) return UNKNOWN;
  return value ? "Oui" : "Non";
}

/** The five ways to reach her, her NIVOL to copy, and the form that changes them. */
function Contacts({ header }: { header: PersonHeader }) {
  const { person, permissions } = header;
  const lines = [
    ["phone", "Téléphone", person.phone],
    ["email", "E-mail", person.email],
    ["email", "E-mail Croix-Rouge", person.crfEmail],
    ["phone", "Téléphone professionnel", person.proPhone],
    ["email", "E-mail professionnel", person.proEmail],
  ] as const;
  return (
    <Section title="Coordonnées">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {lines.map(([kind, label, value]) =>
          value ? (
            <ContactValue key={label} kind={kind} label={label} value={value} />
          ) : (
            <Info key={label} label={label}>
              {null}
            </Info>
          ),
        )}
        <Info label="NIVOL">
          {person.nivol && (
            <span className="flex flex-wrap items-center gap-x-2">
              <Mono>{person.nivol}</Mono>
              <CopyField label="NIVOL" text={person.nivol} />
            </span>
          )}
        </Info>
      </dl>
      {permissions.update && (
        <div className="mt-5 flex flex-col">
          <EditIdentity person={personForActions(header)} />
        </div>
      )}
    </Section>
  );
}

function Commitment({
  person,
  wishedActivities,
}: {
  person: PersonHeader["person"];
  wishedActivities: string[];
}) {
  return (
    <Section title="Engagement">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Info label="Adhérent">{yesNo(person.isMember)}</Info>
        <Info label="Aptitude">
          {person.aptitude ? (
            <>
              {APTITUDE_LABELS[person.aptitude]}
              {person.aptitudeDate && (
                <>
                  {" "}
                  le <Mono>{formatDate(person.aptitudeDate)}</Mono>
                </>
              )}
            </>
          ) : null}
        </Info>
        <Info label="Autre AASC">{yesNo(person.otherAasc)}</Info>
        <Info label="Encadre des mineurs">{yesNo(person.regularMinorSupervisor)}</Info>
        <Info label="Formateur">{yesNo(person.isTrainer)}</Info>
        <Info label="Profession">
          {[person.profession, person.sector, person.company].filter(Boolean).join(", ") || null}
        </Info>
        <Info label="Activités souhaitées">{wishedActivities.join(", ")}</Info>
      </dl>
    </Section>
  );
}

async function Documents({ actor, header, facts, day }: BlockProps) {
  const { person } = header;
  const documents = await listPersonDocuments(getDb(), actor, person.id, facts);
  return (
    <section id="documents" aria-label="Documents" className="scroll-mt-4">
      <DocumentsPanel
        personId={person.id}
        canUpload={header.permissions.uploadDocuments}
        documents={documents.map((d) => ({
          id: d.id,
          kind: d.kind,
          fileName: d.fileName,
          sizeBytes: d.sizeBytes,
          fileMissing: d.fileMissing,
          createdAt: d.createdAt,
          uploadedBy: d.uploadedBy,
          archivedAt: d.archivedAt,
          deadline: {
            value: classifyDeadline(d.expiresAt, day, header.alertDays),
            date: d.expiresAt,
          },
        }))}
      />
    </section>
  );
}

/** Title and link of a block that is not loaded until it is opened. */
function Folded({ title, text, href, link }: Record<"title" | "text" | "href" | "link", string>) {
  return (
    <Section title={title}>
      <p>{text}</p>
      <Link
        href={href}
        className="inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring"
      >
        {link}
      </Link>
    </Section>
  );
}

/** « Arrivée »: application, Gaia, online dossier. */
async function Arrival({ actor, header, facts, day, href }: BlockProps & { href: string }) {
  const { person } = header;
  const db = getDb();
  const canDossier = can(actor, "dossier.manage", { person: facts }).allowed;
  const [tab, dossier, gaia, erasure] = await Promise.all([
    integrationTab(db, actor, person.id, facts, day),
    canDossier ? dossierBlock(db, actor, person.id, facts) : Promise.resolve(null),
    gaiaBlock(db, actor, person.id, facts),
    arrivalErasure(db, actor, person.id, facts),
  ]);
  return (
    <section
      id="arrivee"
      aria-labelledby="arrivee-titre"
      className="flex scroll-mt-4 flex-col gap-4"
    >
      <h2 id="arrivee-titre" className="text-section text-ink">
        Arrivée
      </h2>
      <IntegrationPanel
        personId={person.id}
        firstName={person.firstName}
        href={href}
        tab={tab}
        erasure={erasure}
        today={day.toISOString().slice(0, 10)}
        defaultFollowUpAt={defaultFollowUp(day, tab.followUpDays).toISOString().slice(0, 10)}
      />
      {gaia && (
        <GaiaBlock
          personId={person.id}
          block={gaia}
          erased={erasure.erased}
          birthRequired={erasure.birthRequired}
          canCompleteAttestation={canDossier}
        />
      )}
      {dossier && (
        <DossierBlock
          personId={person.id}
          personRef={person.ref}
          block={dossier}
          holdsErasure={gaia?.erasure?.reason === "DOSSIER_IN_PROGRESS"}
        />
      )}
    </section>
  );
}

async function History({ actor, header, facts }: BlockProps) {
  const events = await timelineOf(getDb(), actor, header.person.id, facts);
  return (
    <div id="historique" className="scroll-mt-4">
      <Section title="Historique complet">
        <TimelineView events={events} />
      </Section>
    </div>
  );
}

/**
 * « Dossier »: journal, contacts, people to notify and sensitive data (never
 * in the first rendering), commitment, documents, then two folded blocks opened by `voir`
 * and loaded only then. For a candidate, « Arrivée » is first and open.
 */
export async function DossierTab({
  voir,
  wholeJournal,
  ...props
}: BlockProps & { voir: string | undefined; wholeJournal: boolean }) {
  const { actor, header, facts, day } = props;
  const { person, permissions } = header;
  const candidate = person.status === "CANDIDATE";
  const [journal, overview, erasure] = await Promise.all([
    personJournal(getDb(), actor, person.id, facts, wholeJournal ? WHOLE_JOURNAL : undefined),
    personOverview(getDb(), actor, person.id, facts, header.alertDays, day),
    permissions.readSensitive ? sensitiveErasure(getDb(), actor, person.id, facts) : null,
  ]);
  const arrivalHref = personHref(person.ref, "arrivee", { wholeJournal });
  // Keyed and always a child of the same list: the message of the end of the
  // arrival survives when the candidate becomes a volunteer and the block moves.
  // It needs `voir=arrivee` in the address by then: finalizing goes there first.
  const arrival = permissions.readCandidacy ? (
    candidate || voir === "arrivee" ? (
      <Arrival key="arrivee" {...props} href={arrivalHref} />
    ) : (
      <Folded
        key="arrivee"
        title="Arrivée"
        text="Du premier contact à l'engagement."
        href={arrivalHref}
        link="Voir l'arrivée"
      />
    )
  ) : null;
  const blocks = [
    <JournalCard
      key="journal"
      personId={person.id}
      note={person.notes}
      entries={journal.entries}
      total={journal.total}
      moreHref={wholeJournal ? undefined : personHref(person.ref, "journalEntier", { voir })}
      followUpHref={permissions.readFollowUp ? personHref(person.ref, "suivi") : undefined}
    />,
    <Contacts key="contacts" header={header} />,
    permissions.readSensitive && (
      <EmergencyContacts
        key="emergency"
        personId={person.id}
        erasedAt={erasure?.erased.contacts ?? null}
      />
    ),
    permissions.readSensitive && (
      <SensitivePanel
        key="sensitive"
        personId={person.id}
        erasure={erasure}
        arrivalHref={arrivalHref}
      />
    ),
    <Commitment key="commitment" person={person} wishedActivities={overview.wishedActivities} />,
    permissions.readDocuments && <Documents key="documents" {...props} />,
  ];
  return (
    <div className="flex flex-col gap-6">
      {[
        ...(candidate ? [arrival, ...blocks] : [...blocks, arrival]),
        voir === "historique" ? (
          <History key="historique" {...props} />
        ) : (
          <Folded
            key="historique"
            title="Historique complet"
            text="Tout ce qui s'est passé, année par année."
            href={personHref(person.ref, "historique", { wholeJournal })}
            link="Voir l'historique"
          />
        ),
      ]}
    </div>
  );
}
