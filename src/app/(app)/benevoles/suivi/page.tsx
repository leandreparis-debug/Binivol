import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { personDisplayName } from "@/components/person/PersonName";
import { cn } from "@/lib/cn";
import { formatDate, toParisDay } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { b3ToCheck, type B3ToCheck } from "@/server/sensitive";
import { peopleToCallBack } from "@/server/services/callBacks";
import { followUpBoard } from "@/server/services/followUps";
import { CallBackList } from "./CallBackList";
import { FollowUpCards, followUpHref, VIEWS } from "./FollowUpCards";
import { PointList } from "./PointList";

export const metadata: Metadata = { title: "Suivi des bénévoles" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** « Points à faire » under each filter: its title, and what an empty list means. */
const POINTS = {
  all: {
    title: "Points à faire",
    empty: "Aucun point à faire dans le mois qui vient.",
    emptyMine: "Aucun point avec toi dans le mois qui vient.",
  },
  retard: {
    title: "Points en retard",
    empty: "Aucun point en retard.",
    emptyMine: "Aucun point en retard avec toi.",
  },
  mois: {
    title: "Points à venir ce mois",
    empty: "Aucun point prévu ce mois.",
    emptyMine: "Aucun point prévu ce mois avec toi.",
  },
};

/**
 * « Suivi », a tab of « Bénévoles »: the points to do, late or within 31 days,
 * and the people neither seen nor called for a while. The B3 checks stay folded
 * at the bottom until « Aujourd'hui » shows them.
 */
export default async function FollowUpPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageAccess("followUp.manage");
  const raw = await searchParams;
  const view = VIEWS.find((v) => v === first(raw.voir)) ?? null;
  // Nobody is assigned to the people of « À relancer »: an old link opens with everybody.
  const mine = view !== "relancer" && first(raw.responsable) === "moi";
  const all = first(raw.tous) === "1";
  const today = toParisDay();
  const db = getDb();
  const [board, callBacks, b3] = await Promise.all([
    followUpBoard(db, actor, { owner: mine ? "me" : "all" }, today),
    peopleToCallBack(db, actor, today),
    canSome(actor, "b3.manage") ? b3ToCheck(db, actor, today) : null,
  ]);
  const late = board.filter((f) => f.bucket === "overdue");
  const month = board.filter((f) => f.bucket !== "overdue");
  const points = (view === "retard" ? late : view === "mois" ? month : board).map((f) => ({
    id: f.id,
    personId: f.personId,
    ref: f.ref,
    name: personDisplayName(f),
    kind: f.kind,
    scheduledAt: f.scheduledAt,
    owner: f.ownerId === actor.userId ? "toi" : f.owner,
    phone: f.phone,
    email: f.email,
    otherOpenAt: f.otherOpenAt,
  }));
  return (
    <>
      <PageHeader title="Bénévoles" subtitle="Points à faire et personnes à relancer." />
      <FollowUpCards
        counts={{ retard: late.length, mois: month.length, relancer: callBacks.people.length }}
        view={view}
        mine={mine}
        all={all}
      />
      <div className={cn("grid grid-cols-1 items-start gap-4", view === null && "lg:grid-cols-2")}>
        {view !== "relancer" && (
          <PointList
            title={POINTS[view ?? "all"].title}
            points={points}
            today={today}
            empty={POINTS[view ?? "all"][mine ? "emptyMine" : "empty"]}
          />
        )}
        {(view === null || view === "relancer") && (
          <CallBackList
            {...callBacks}
            today={today}
            canChange={canSome(actor, "setting.manage")}
            showAll={all}
            allHref={followUpHref(view, mine, true)}
          />
        )}
      </div>
      {b3 && <B3Block people={b3} />}
    </>
  );
}

/** Dates only, never the outcome of a check. */
function B3Block({ people }: { people: B3ToCheck[] }) {
  return (
    <details className="mt-6">
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-control text-section text-ink focus-ring">
        B3 à vérifier cette année ({people.length})
      </summary>
      {people.length === 0 ? (
        <p className="py-2 text-body text-ink">Tous les encadrants de mineurs sont vérifiés.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line" data-testid="b3-to-check">
          {people.map((p) => (
            <li
              key={p.personId}
              className="flex flex-wrap items-center justify-between gap-x-3 py-2"
            >
              <Link
                href={personHref(p.ref, "suivi")}
                className="inline-flex min-h-11 items-center rounded-inner text-body text-ink underline-offset-4 focus-ring hover:underline"
              >
                {p.firstName} {p.lastName}
              </Link>
              <span className="text-small text-ink">
                {p.lastCheckedAt
                  ? `Dernière vérification le ${formatDate(p.lastCheckedAt)}`
                  : "Jamais vérifié"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
