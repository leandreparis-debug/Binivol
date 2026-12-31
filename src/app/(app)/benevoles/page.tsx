import type { Metadata } from "next";
import Link from "next/link";
import { SearchX } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { personDisplayName } from "@/components/person/PersonName";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import { directoryHref, type DirectoryQuery } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";
import { loadIndicators } from "@/server/dashboard/indicators";
import { getDb } from "@/server/db";
import { proposableTraining } from "@/server/services/dateProposals";
import { canSome } from "@/server/policy/can";
import {
  directoryEmails,
  directoryShowsArchived,
  listDirectory,
  parseDirectoryQuery,
} from "@/server/services/directory";
import { PSE_ON_NETWORK } from "@/server/personGlance";
import { skillNames, skillOptions } from "@/server/services/directorySkills";
import { DirectoryFilters } from "./DirectoryFilters";
import { DirectoryList, type DirectoryItem } from "./DirectoryList";

export const metadata: Metadata = { title: "Bénévoles" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pageHref(query: DirectoryQuery, cursor: string): string {
  const href = directoryHref(query);
  return `${href}${href.includes("?") ? "&" : "?"}apres=${cursor}`;
}

/** Everybody but the candidates, who are in Parcours. */
const everybody = (query: DirectoryQuery): DirectoryQuery => ({
  ...query,
  statut: ["ACTIVE", "PAUSED", "SUSPENDED", "INACTIVE", "LEFT"],
  archives: true,
});

function Nobody({ query }: { query: DirectoryQuery }) {
  const wider = directoryHref(everybody(query));
  return (
    <EmptyState
      icon={<SearchX />}
      title="Personne ne correspond."
      description="Les candidats se trouvent dans Parcours."
      action={
        <div className="flex flex-col items-center gap-2">
          <Button asChild>
            <Link href="/benevoles">Effacer la recherche et les filtres</Link>
          </Button>
          {query.q !== "" && wider !== directoryHref(query) && (
            <Button asChild variant="outline" className="h-auto min-h-[46px] whitespace-normal">
              <Link href={wider}>
                Chercher aussi parmi les personnes suspendues, parties ou archivées
              </Link>
            </Button>
          )}
        </div>
      }
    />
  );
}

/** « Annuaire », the first tab of « Bénévoles »: find anybody, with or without a skill. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("person.directory.read");
  const query = parseDirectoryQuery(await searchParams);
  const db = getDb();
  const today = toParisDay();
  const [lacked, ...others] = query.sans.codes;
  const [page, emails, skills, names, indicators, propose] = await Promise.all([
    listDirectory(db, actor, query, { day: today }),
    directoryEmails(db, actor, query, today),
    skillOptions(db, actor, today),
    skillNames(db),
    loadIndicators(db),
    lacked && others.length === 0 ? proposableTraining(db, actor, lacked) : null,
  ]);
  const items = page.rows.map((row): DirectoryItem => ({
    id: row.id,
    ref: row.ref,
    firstName: row.firstName,
    lastName: row.usageName ?? row.lastName,
    name: personDisplayName(row),
    status: row.status,
    email: row.email,
    phone: row.phone,
    archived: row.archived,
    canOpen: row.canOpen,
    canDo: row.canDo,
    lastMission: row.lastMission,
    missions12: row.missions12,
    toSettle: row.toSettle,
  }));
  return (
    <>
      <PageHeader title="Bénévoles" className="mb-4" />
      <DirectoryFilters
        query={query}
        total={page.total}
        shortcuts={page.shortcuts}
        skills={skills}
        names={names}
        indicators={indicators}
        canSeeArchived={directoryShowsArchived(actor)}
        emails={emails}
        canExport={canSome(actor, "person.export")}
        propose={propose}
      >
        {page.total === 0 ? (
          <Nobody query={query} />
        ) : (
          <DirectoryList
            key={`${directoryHref(query)} ${query.apres ?? ""}`}
            items={items}
            query={query}
            today={today}
            names={{ ...names, [PSE_ON_NETWORK.code]: PSE_ON_NETWORK.label }}
          />
        )}
        {(query.apres ?? page.nextCursor) && (
          <nav aria-label="Pages de l'annuaire" className="mt-4 flex flex-wrap justify-end gap-2">
            {query.apres && (
              <Button asChild variant="outline">
                <Link href={directoryHref(query)}>Première page</Link>
              </Button>
            )}
            {page.nextCursor && (
              <Button asChild>
                <Link href={pageHref(query, page.nextCursor)}>Page suivante</Link>
              </Button>
            )}
          </nav>
        )}
      </DirectoryFilters>
    </>
  );
}
