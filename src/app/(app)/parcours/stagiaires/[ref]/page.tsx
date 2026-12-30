import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { personDisplayName } from "@/components/person/PersonName";
import { TabNav } from "@/components/person/TabNav";
import { Button } from "@/components/ui/Button";
import { toParisDay } from "@/lib/dates";
import type { RawParams } from "@/lib/directoryFilters";
import { WHOLE_JOURNAL } from "@/lib/journalForms";
import { personHref } from "@/lib/personTabs";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { personJournal } from "@/server/services/journal";
import { lookupPerson, personHeader, personTrainings } from "@/server/services/personProfile";
import { postToFind } from "@/server/trainees";
import { traineePage } from "@/server/services/trainees";
import { JournalCard } from "../../../benevoles/[ref]/JournalCard";
import { PersonHeader } from "../../../benevoles/[ref]/PersonHeader";
import { loadOffers } from "../offers";
import { traineeHref } from "../query";
import { StepsTab } from "./StepsTab";

export const metadata: Metadata = { title: "Parcours d'un stagiaire" };

/**
 * /parcours/stagiaires/[ref]: the steps of a trainee, or her journal, the one
 * of her person page. Without an open track, that page replaces this one.
 */
export default async function TraineeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<RawParams>;
}) {
  const actor = await requirePageAccess("trainee.manage");
  const db = getDb();
  const day = toParisDay();
  const lookup = await lookupPerson(db, actor, (await params).ref);
  if (lookup.status === "notFound") notFound();
  if (lookup.status === "forbidden" || lookup.access !== "full") forbidden();
  const { personId, facts } = lookup;
  const track = await traineePage(db, actor, personId, facts, day);
  const header = await personHeader(db, actor, personId, facts, day);
  const { person } = header;
  if (!track) redirect(personHref(person.ref));

  const { onglet, journal } = await searchParams;
  const onJournal = onglet === "journal";
  const whole = journal === "tout";
  const { steps } = track;
  const [comments, trainings, offers] = await Promise.all([
    personJournal(db, actor, personId, facts, whole ? WHOLE_JOURNAL : undefined),
    onJournal ? null : personTrainings(db, actor, personId, facts, header.alertDays, day),
    loadOffers(
      db,
      actor,
      {
        dates: !onJournal && steps.modules.some((m) => m.state === "MISSING"),
        posts: !onJournal && postToFind(steps),
        pse: !onJournal && steps.ready && steps.pse.state === "MISSING",
      },
      day,
    ),
  ]);
  return (
    <>
      <BackLink href="/parcours/stagiaires">Stagiaires</BackLink>
      <div className="grid grid-cols-1 gap-5 lg:mt-2 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] lg:items-start lg:gap-7">
        <PersonHeader header={header} day={day}>
          <Button asChild variant="outline">
            <Link href={personHref(person.ref)}>Voir sa fiche</Link>
          </Button>
        </PersonHeader>
        <div className="flex min-w-0 flex-col gap-5">
          <TabNav
            tabs={[
              { key: "etapes", label: "Étapes", href: traineeHref(person.ref) },
              {
                key: "journal",
                label: comments.total > 0 ? `Journal ${String(comments.total)}` : "Journal",
                href: traineeHref(person.ref, "journal"),
              },
            ]}
            active={onJournal ? "journal" : "etapes"}
            label="Étapes ou journal"
          />
          {trainings ? (
            <StepsTab
              person={{ id: personId, ref: person.ref, name: personDisplayName(person) }}
              track={track}
              lines={trainings.groups.flatMap((g) => g.lines)}
              offers={offers}
              day={day}
            />
          ) : (
            <JournalCard
              personId={personId}
              note={person.notes}
              entries={comments.entries}
              total={comments.total}
              moreHref={whole ? undefined : traineeHref(person.ref, "wholeJournal")}
              followUpHref={
                header.permissions.readFollowUp ? personHref(person.ref, "suivi") : undefined
              }
            />
          )}
        </div>
      </div>
    </>
  );
}
