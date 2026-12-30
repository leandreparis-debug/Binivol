import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { StatusDot } from "@/components/ui/StatusDot";
import { personHref } from "@/lib/personTabs";
import { toVolunteerStatus } from "@/lib/status";
import { isoDay } from "@/lib/todos";
import type { TraineeFilter, TraineeRow } from "@/server/services/trainees";
import type { TrainingDateRow } from "@/server/services/trainingDates";
import { knownDates } from "../../formations/dateText";
import {
  commentsText,
  fieldText,
  moduleName,
  modulesText,
  nextAction,
  pseChip,
} from "../traineeText";
import { GearDialog } from "./GearDialog";
import { type ComingPost, PostDialog } from "./PostDialog";
import { traineeHref } from "./query";
import { RegisterStep } from "./RegisterStep";
import { StepBar, StepBars } from "./StepBar";

/** What the buttons of the rows offer. */
export interface TraineeOffers {
  dates: TrainingDateRow[];
  posts: ComingPost[];
  /** The training a trainee is registered for in the end; null when the reference list has none. */
  pse: { id: string; code: string; label: string } | null;
}

const HEADERS = ["Stagiaire", "Tronc commun", "Terrain", "PSE", "Journal", "Prochaine étape"];
const linkClasses =
  "inline-flex min-h-11 items-center rounded-inner underline underline-offset-4 focus-ring";

/**
 * The trainees, one row each: a table on a computer, one block per person on a
 * phone (the same elements, so that a window opens from one button only).
 */
export function TraineeList({
  title,
  rows,
  filter,
  offers,
  day,
}: {
  title: string;
  rows: TraineeRow[];
  filter: TraineeFilter | null;
  offers: TraineeOffers;
  day: Date;
}) {
  return (
    <Card tabIndex={-1} data-focus-after="" className="focus-ring">
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle id="liste-stagiaires">{title}</CardTitle>
        <span className="text-small text-ink">{rows.length}</span>
      </div>
      <p className="mt-2 mb-3 flex flex-wrap gap-x-4 gap-y-1 text-small text-ink">
        {(
          [
            ["DONE", "Fait"],
            ["PLANNED", "Date prise"],
            ["MISSING", "À faire"],
          ] as const
        ).map(([state, text]) => (
          <span key={state} className="inline-flex items-center gap-1.5">
            <StepBar state={state} />
            {text}
          </span>
        ))}
      </p>
      <table
        aria-labelledby="liste-stagiaires"
        className="w-full text-left text-small text-ink max-lg:block"
      >
        <thead className="max-lg:hidden">
          <tr>
            {HEADERS.map((header) => (
              <th
                key={header}
                scope="col"
                className="py-2 pr-6 font-semibold whitespace-nowrap last:pr-0"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-lg:block">
          {rows.map((row) => (
            <Row key={row.personId} {...{ row, filter, offers, day }} />
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** On a phone, the header of the column is beside the value. */
function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <td className="max-lg:col-span-2 max-lg:grid max-lg:grid-cols-[6.5rem_minmax(0,1fr)] max-lg:gap-x-3 lg:py-3 lg:pr-6 lg:align-middle">
      <span className="lg:hidden">{label}</span>
      <span className="flex min-w-0 flex-col items-start gap-1 *:first:w-full">{children}</span>
    </td>
  );
}

function Row({
  row,
  filter,
  offers,
  day,
}: {
  row: TraineeRow;
  filter: TraineeFilter | null;
  offers: TraineeOffers;
  day: Date;
}) {
  const { steps, ref, name } = row;
  const chip = pseChip(steps, day);
  return (
    <tr className="border-t border-line max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-3 max-lg:py-3">
      <th scope="row" className="font-normal max-lg:col-span-2 lg:w-[18%] lg:py-3 lg:pr-6">
        <Link
          href={traineeHref(ref)}
          className="inline-flex min-h-11 items-center rounded-inner text-body font-semibold wrap-anywhere focus-ring hover:underline"
        >
          {name}
        </Link>
        {row.status !== "ACTIVE" && (
          <StatusDot status={toVolunteerStatus(row.status)} className="flex" />
        )}
      </th>
      <Cell label="Tronc commun">
        <StepBars states={steps.modules.map((m) => m.state)} />
        <span>{modulesText(steps, day)}</span>
      </Cell>
      <Cell label="Terrain">
        <StepBars states={[steps.gear.state, steps.post.state]} />
        <span>{fieldText(steps, day)}</span>
      </Cell>
      <Cell label="PSE">
        <span>
          {chip.tone ? (
            // Beside its label, a narrow phone has no room for one line.
            <Chip
              tone={chip.tone}
              className="max-lg:h-auto max-lg:min-h-7 max-lg:whitespace-normal"
            >
              {chip.text}
            </Chip>
          ) : (
            chip.text
          )}
        </span>
      </Cell>
      <td className="lg:pr-6">
        <Link
          href={traineeHref(ref, row.comments > 0 ? "journal" : "write")}
          aria-label={`${commentsText(row.comments)}, ${name}`}
          className={linkClasses}
        >
          {commentsText(row.comments)}
        </Link>
      </td>
      <td className="lg:w-px lg:whitespace-nowrap">
        <NextButton {...{ row, filter, offers, day }} />
      </td>
    </tr>
  );
}

function NextButton({
  row,
  filter,
  offers,
  day,
}: {
  row: TraineeRow;
  filter: TraineeFilter | null;
  offers: TraineeOffers;
  day: Date;
}) {
  const { personId, ref, name, steps } = row;
  const action = nextAction(steps, filter ?? undefined);
  switch (action.kind) {
    case "MODULE": {
      const { referenceId, label } = action.module;
      return (
        <RegisterStep
          // Another module comes next: its window starts afresh.
          key={referenceId}
          personId={personId}
          name={name}
          training={{ referenceId, name: moduleName(action.module), label }}
          dates={knownDates(offers.dates, referenceId, day)}
        />
      );
    }
    case "GEAR":
      return (
        <GearDialog
          short
          personId={personId}
          name={name}
          gear={{ state: steps.gear.state, on: steps.gear.on && isoDay(steps.gear.on) }}
          today={isoDay(day)}
        />
      );
    case "POST":
      return (
        <PostDialog
          label="Placer"
          personId={personId}
          personRef={ref}
          name={name}
          posts={offers.posts}
        />
      );
    case "PSE": {
      // No PSE in the reference list: only her page is left.
      if (!offers.pse) return <PageButton personRef={ref} name={name} />;
      const { id, code, label } = offers.pse;
      return (
        <RegisterStep
          pse
          personId={personId}
          name={name}
          training={{ referenceId: id, name: code, label }}
          dates={knownDates(offers.dates, id, day)}
        />
      );
    }
    case "PSE_RESULT":
      return (
        <Button asChild size="sm">
          <Link
            href={traineeHref(ref, "pse")}
            aria-label={`${action.label} le résultat du PSE, ${name}`}
          >
            {action.label}
          </Link>
        </Button>
      );
    case "ARRIVAL":
      return (
        <Button asChild size="sm">
          <Link href={personHref(ref, "arrivee")} aria-label={`${action.label}, ${name}`}>
            {action.label}
          </Link>
        </Button>
      );
    case "VIEW":
      return <PageButton personRef={ref} name={name} />;
  }
}

function PageButton({ personRef, name }: { personRef: string; name: string }) {
  return (
    <Button asChild size="sm" variant="soft">
      <Link href={traineeHref(personRef)} aria-label={`Voir ${name}`}>
        Voir
      </Link>
    </Button>
  );
}
