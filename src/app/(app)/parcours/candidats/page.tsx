import type { Metadata } from "next";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import type { RawParams } from "@/lib/directoryFilters";
import { CANDIDACY_STAGE_LABELS } from "@/lib/labels";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { OPEN_STAGES, type OpenStage } from "@/server/candidacy/machine";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import { candidacyBoard, type CandidateCard } from "@/server/services/candidacies";
import { candidateSteps } from "@/server/services/today";
import { CandidateFilters } from "./CandidateFilters";
import { CandidateList } from "./CandidateList";
import { NewCandidateDialog } from "./NewCandidateDialog";
import { candidatesHref, NO_FILTER, parseCandidatesQuery } from "./query";
import { StepChart } from "./StepChart";

export const metadata: Metadata = { title: "Candidats" };

/** Late reminders first, then the nearest; the abandoned ones last. */
function urgency(a: CandidateCard, b: CandidateCard): number {
  const rank = { overdue: 0, today: 1, planned: 2, none: 3 } as const;
  const of = (card: CandidateCard) => (card.stage === "ABANDONED" ? 4 : rank[card.followUp]);
  return (
    of(a) - of(b) || (a.followUpAt?.getTime() ?? Infinity) - (b.followUpAt?.getTime() ?? Infinity)
  );
}

/**
 * /parcours/candidats: where the candidates stand, then one row each. Steps
 * change through the buttons of « Arrivée », on the page of the person; the
 * button of a row is the one of her line in « Aujourd'hui ».
 */
export default async function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  const actor = await requirePageAccess("candidacy.manage");
  const query = parseCandidatesQuery(await searchParams);
  const today = toParisDay();
  const db = getDb();
  const [board, steps] = await Promise.all([
    candidacyBoard(db, actor, {
      owner: query.responsable === "moi" ? "me" : (query.responsable ?? "all"),
      overdueOnly: query.retard,
      source: query.source,
      showAbandoned: query.abandons,
      gaiaOnly: query.gaia,
    }),
    candidateSteps(db, actor, today),
  ]);
  // Counted on the listed people, so that a step always opens as many rows as it says.
  const counts = Object.fromEntries(
    OPEN_STAGES.map((stage) => [stage, board.cards.filter((c) => c.stage === stage).length]),
  ) as Record<OpenStage, number>;
  const cards = board.cards
    .filter((card) => query.etape === null || card.stage === query.etape)
    .sort(urgency);
  // Abandoned: only a signed dossier still waits, known by the person.
  const stepOf = (card: CandidateCard) =>
    steps.get(card.stage === "ABANDONED" ? card.personId : card.candidacyId) ?? null;
  const everybody = candidatesHref(NO_FILTER);
  const filtered = candidatesHref(query) !== everybody;

  return (
    <>
      <PageHeader
        title="Parcours"
        className="mb-5 items-center"
        actions={
          can(actor, "candidacy.create").allowed && <NewCandidateDialog sources={board.sources} />
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <StepChart counts={counts} query={query} />
          <CandidateFilters
            query={query}
            owner={board.owners.find((o) => o.id === query.responsable)?.name ?? null}
            sources={board.sources}
          />
        </div>
        <CandidateList
          title={
            query.etape
              ? CANDIDACY_STAGE_LABELS[query.etape]
              : filtered
                ? "Candidats filtrés"
                : "Tous les candidats"
          }
          rows={cards.map((card) => ({ card, step: stepOf(card) }))}
          today={isoDay(today)}
          empty={
            <EmptyState
              icon={<UserPlus />}
              title={
                query.etape
                  ? "Personne à cette étape."
                  : filtered
                    ? "Personne avec ces filtres."
                    : "Aucun candidat pour l'instant."
              }
              action={
                filtered && (
                  <Button asChild variant="outline">
                    <Link href={everybody}>Voir tous les candidats</Link>
                  </Button>
                )
              }
            />
          }
        />
      </div>
    </>
  );
}
