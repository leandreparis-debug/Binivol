import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import type { RawParams } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { traineeBoard, type TraineeFilter } from "@/server/services/trainees";
import { nextAction, withdrawnText } from "../traineeText";
import { loadOffers } from "./offers";
import { parseTraineesQuery, traineesHref } from "./query";
import { TraineeCards } from "./TraineeCards";
import { TraineeList } from "./TraineeList";

export const metadata: Metadata = { title: "Stagiaires" };

const TITLES: Record<TraineeFilter, string> = {
  MODULES: "Tronc commun à programmer",
  GEAR: "Matériel à découvrir",
  POST: "Poste à trouver",
  PSE: "PSE, prêts ou inscrits",
};

/** /parcours/stagiaires: the trainees, their steps and the button for the next one. */
export default async function TraineesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const actor = await requirePageAccess("trainee.manage");
  const query = parseTraineesQuery(await searchParams);
  const { filter, withdrawn } = query;
  const day = toParisDay();
  const db = getDb();
  const board = await traineeBoard(db, actor, { ...(filter && { filter }), withdrawn }, day);
  const kinds = new Set(board.rows.map((r) => nextAction(r.steps, filter ?? undefined).kind));
  const offers = await loadOffers(
    db,
    actor,
    { dates: kinds.has("MODULE"), posts: kinds.has("POST"), pse: kinds.has("PSE") },
    day,
  );
  return (
    <>
      <PageHeader title="Parcours" className="mb-5" />
      <TraineeCards counts={board.counts} query={query} />
      {board.rows.length > 0 ? (
        <TraineeList
          title={
            filter ? TITLES[filter] : withdrawn ? "Suspendus ou inactifs" : "Tous les stagiaires"
          }
          rows={board.rows}
          filter={filter}
          offers={offers}
          day={day}
        />
      ) : (
        <EmptyState
          icon={<GraduationCap />}
          title={filter ? "Personne à cette étape." : "Aucun stagiaire suivi pour l'instant."}
          action={
            filter && (
              <Button asChild variant="outline">
                <Link href={traineesHref({ filter: null, withdrawn })}>
                  Voir tous les stagiaires
                </Link>
              </Button>
            )
          }
        />
      )}
      {(withdrawn || board.withdrawn > 0) && (
        <p className="mt-3">
          <Link
            href={traineesHref({ filter: null, withdrawn: !withdrawn })}
            className="inline-flex min-h-11 items-center rounded-inner font-semibold underline underline-offset-4 focus-ring"
          >
            {withdrawn ? "Voir les stagiaires actifs" : withdrawnText(board.withdrawn)}
          </Link>
        </p>
      )}
    </>
  );
}
