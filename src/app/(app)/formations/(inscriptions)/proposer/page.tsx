import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDate, toParisDay } from "@/lib/dates";
import { directoryHref, parseDirectoryQuery } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { proposalPage } from "@/server/services/dateProposals";
import { isoDay } from "../../dateText";
import { trainingName } from "../../proposalText";
import { ProposalForm } from "../../ProposalForm";

export const metadata: Metadata = { title: "Proposer des dates" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Writes the message that proposes dates of one training, to the people of
 * « À inscrire », or of a search of the directory (`annuaire=1` and its filters).
 */
export default async function ProposePage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("trainingSession.manage");
  const { formation, annuaire, ...rest } = await searchParams;
  if (typeof formation !== "string") notFound();
  const directory = annuaire === "1" ? { ...parseDirectoryQuery(rest), apres: null } : null;
  const today = toParisDay();
  const page = await proposalPage(getDb(), actor, { code: formation, directory }, today);
  if (!page) notFound();
  return (
    <>
      {directory ? (
        <BackLink href={directoryHref(directory)}>Annuaire</BackLink>
      ) : (
        <BackLink href="/formations/a-inscrire">À inscrire</BackLink>
      )}
      <PageHeader title="Proposer des dates" subtitle={trainingName(page.name)} className="mb-0" />
      {page.people.length === 0 ? (
        <EmptyState
          title={
            page.planned > 0
              ? "Tout le monde a déjà une date."
              : "Personne n'attend cette formation."
          }
        />
      ) : (
        <ProposalForm
          referenceId={page.referenceId}
          name={page.name}
          author={actor.name}
          today={isoDay(today)}
          planned={page.planned}
          people={page.people.map((p) => ({
            ...p,
            until: p.until && isoDay(p.until),
            proposedAt: p.proposedAt && formatDate(p.proposedAt),
          }))}
          known={page.dates.map((d) => ({
            day: isoDay(d.startDate),
            lastDay: d.endDate && d.endDate > d.startDate ? isoDay(d.endDate) : "",
            startTime: "",
            endTime: "",
            place: d.place ?? "",
          }))}
        />
      )}
    </>
  );
}
