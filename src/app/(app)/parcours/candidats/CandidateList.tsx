import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { cn } from "@/lib/cn";
import { formatDayInWords } from "@/lib/dates";
import { CANDIDACY_STAGE_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { OPEN_STAGES, stageProgress } from "@/server/candidacy/machine";
import { DEFAULT_NEXT_ACTIONS } from "@/server/candidacy/rules";
import type { CandidateCard } from "@/server/services/candidacies";

/** The candidates, one row each. A row opens « Arrivée » on the page of the person. */
export function CandidateList({
  title,
  cards,
  today,
}: {
  title: string;
  cards: CandidateCard[];
  today: Date;
}) {
  return (
    <section aria-labelledby="liste-candidats">
      <Card>
        <div className="flex items-baseline justify-between gap-3">
          <CardTitle id="liste-candidats">{title}</CardTitle>
          <span className="text-small text-ink">{cards.length}</span>
        </div>
        <ul className="mt-3 flex flex-col divide-y divide-line border-t border-line">
          {cards.map((card) => (
            <li key={card.candidacyId}>
              <CandidateRow card={card} today={today} />
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function CandidateRow({ card, today }: { card: CandidateCard; today: Date }) {
  const step = stageProgress(card.stage);
  return (
    <Link
      href={personHref(card.ref, "arrivee")}
      className="flex items-center gap-3 rounded-inner py-3 text-ink focus-ring hover:bg-band/60"
    >
      <span className="grid min-w-0 flex-1 gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_17rem] md:items-center">
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="max-w-full font-semibold break-words">
            {card.firstName} {card.lastName}
          </span>
          <Reason card={card} today={today} />
        </span>
        <span className="flex flex-col gap-1">
          {step > 0 && (
            <span aria-hidden="true" className="flex max-w-40 gap-[3px]">
              {OPEN_STAGES.map((stage, i) => (
                <span
                  key={stage}
                  className={cn("h-1.5 flex-1 rounded-pill", i < step ? "bg-action" : "bg-band")}
                />
              ))}
            </span>
          )}
          <span className="text-small">
            {CANDIDACY_STAGE_LABELS[card.stage]},{" "}
            {card.owner ? `avec ${card.owner}` : "sans responsable"}
          </span>
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
    </Link>
  );
}

/** Why the candidate is there: the reminder first, then what is left to do. */
function Reason({ card, today }: { card: CandidateCard; today: Date }) {
  const day = card.followUpAt && formatDayInWords(card.followUpAt, today);
  const atGaia = card.stage === "GAIA";
  const next = atGaia && card.nextAction === DEFAULT_NEXT_ACTIONS.GAIA ? null : card.nextAction;
  return (
    <>
      {card.followUp === "overdue" && day && (
        <Chip
          tone="danger"
          className="h-auto min-h-7 py-1 whitespace-normal"
        >{`À rappeler depuis le ${day}`}</Chip>
      )}
      {card.followUp === "today" && <Chip tone="warn">À rappeler aujourd&apos;hui</Chip>}
      {atGaia && <span className="text-small">NIVOL à ajouter</span>}
      {next && <span className="max-w-full text-small break-words">{next}</span>}
      {card.followUp === "planned" && day && (
        <span className="text-small">{`À rappeler le ${day}`}</span>
      )}
    </>
  );
}
