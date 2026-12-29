import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/StatusDot";
import { personHref } from "@/lib/personTabs";
import { toVolunteerStatus } from "@/lib/status";
import { requirePageAccess } from "@/server/auth/page";
import { OUTSIDE_PERIOD, parseFigureQuery, UNKNOWN_LIST } from "@/server/dashboard/peopleFigures";
import { getDb } from "@/server/db";
import { figurePeople } from "@/server/services/peopleFigures";
import { strengthHref } from "../query";

export const metadata: Metadata = { title: "Effectifs, la liste" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Why a wrong address lists nobody: its empty list is not a figure of zero. */
const WRONG_ADDRESS: Partial<Record<string, string>> = {
  [UNKNOWN_LIST]: "Cette adresse ne correspond à aucun chiffre.",
  [OUTSIDE_PERIOD]: "Ce mois n'est pas dans la période choisie.",
};

/** The people behind a figure of « Effectifs », as many as it says. */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("dashboard.dlus.read");
  const query = parseFigureQuery(await searchParams);
  const { title, people } = await figurePeople(getDb(), actor, query);
  const wrong = WRONG_ADDRESS[title];
  const trend = query.voir === "evolution" && title !== UNKNOWN_LIST ? query.cle : null;
  const back = strengthHref(query.periode, trend);
  return (
    <>
      <BackLink href={back}>Effectifs</BackLink>
      <PageHeader title={title} className="mb-5" />
      {wrong ? (
        <div className="flex flex-col items-start gap-4">
          <p className="text-body">{wrong}</p>
          <Button asChild>
            <Link href={back}>Revenir aux chiffres</Link>
          </Button>
        </div>
      ) : people.length === 0 ? (
        <p className="text-body">Personne dans cette liste.</p>
      ) : (
        <>
          <p className="mb-2 text-body font-semibold">
            {people.length} personne{people.length >= 2 && "s"}
          </p>
          <ul className="flex max-w-3xl flex-col divide-y divide-line border-y border-line">
            {people.map((p) => (
              <li key={p.ref} className="py-2">
                <span className="flex flex-wrap items-center gap-x-3">
                  <Link
                    href={personHref(p.ref)}
                    className="inline-flex min-h-11 min-w-11 items-center rounded-inner font-semibold wrap-anywhere text-ink underline-offset-4 focus-ring hover:underline"
                  >
                    {p.name}
                  </Link>
                  {p.status !== "ACTIVE" && <StatusDot status={toVolunteerStatus(p.status)} />}
                  {p.archived && <span className="text-small text-muted">Archivée</span>}
                </span>
                <p className="text-small tabular-nums">{p.detail}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
