import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { OPEN_STAGES, type OpenStage } from "@/server/candidacy/machine";
import { candidatesHref, type CandidatesQuery } from "./query";

/** The five steps in one word: they stand side by side on a phone. */
const SHORT: Record<OpenStage, string> = {
  FIRST_CONTACT: "Contact",
  MEETING: "Rencontre",
  CONFIRMED: "Engagé",
  FILE: "Dossier",
  GAIA: "Gaia",
};
const BAR_MIN = 14;
const BAR_MAX = 74;

/** « Où en sont-ils ? »: one column per step. A column filters the list; the chosen one lifts the filter. */
export function StepChart({
  counts,
  query,
}: {
  counts: Record<OpenStage, number>;
  query: CandidatesQuery;
}) {
  const most = Math.max(1, ...Object.values(counts));
  return (
    <Card>
      <CardTitle id="etapes">Où en sont-ils ?</CardTitle>
      <nav
        aria-labelledby="etapes"
        className="mt-3 grid grid-cols-5 items-end gap-1 max-sm:gap-0.5"
      >
        {OPEN_STAGES.map((stage) => {
          const chosen = query.etape === stage;
          const count = counts[stage];
          return (
            <Link
              key={stage}
              href={candidatesHref({ ...query, etape: chosen ? null : stage })}
              scroll={false}
              aria-current={chosen ? "true" : undefined}
              className={cn(
                "flex min-w-0 flex-col-reverse items-center gap-1.5 rounded-inner py-2 text-ink focus-ring hover:bg-band/60",
                chosen && "bg-band inset-ring inset-ring-ink",
              )}
            >
              <span className={cn("text-mono", chosen && "font-bold")}>{SHORT[stage]}</span>
              <span
                aria-hidden="true"
                className={cn(
                  "w-11 max-w-full rounded-bar",
                  count > 0 ? "bg-action" : chosen ? "bg-surface" : "bg-band",
                )}
                style={{
                  height: BAR_MIN + Math.round(((BAR_MAX - BAR_MIN) * count) / most),
                }}
              />
              <span className="text-section">{count}</span>
            </Link>
          );
        })}
      </nav>
    </Card>
  );
}
