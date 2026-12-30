"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Toast } from "@/components/ui/Toast";
import { cn } from "@/lib/cn";
import { formatDayInWords } from "@/lib/dates";
import { CANDIDACY_STAGE_LABELS } from "@/lib/labels";
import { personHref } from "@/lib/personTabs";
import { OPEN_STAGES, stageProgress } from "@/server/candidacy/machine";
import { DEFAULT_NEXT_ACTIONS } from "@/server/candidacy/rules";
import type { CandidateCard } from "@/server/services/candidacies";
import type { CandidateStep } from "@/server/today";
import { type Arrival, ArrivalDialog, type ArrivalDraft } from "../../(aujourdhui)/ArrivalDialog";
import { buttonOf, focusAfter, keysIn } from "../../(aujourdhui)/rowFocus";

export interface CandidateRowData {
  card: CandidateCard;
  /** What comes next; null for an abandoned candidacy. */
  step: CandidateStep | null;
}
interface Opened {
  arrival: Arrival;
  reason: string;
}

const arrivalOf = ({ step }: CandidateRowData): Opened[] =>
  step?.action.type === "arrival" ? [{ arrival: step.action, reason: step.reason }] : [];

/**
 * The candidates, one row each: it opens « Arrivée » on the page of the person,
 * and its button does the next step. The window and the message are held here,
 * outside the rows: with a filter, a candidate leaves the list once she is done.
 */
export function CandidateList({
  title,
  rows,
  today,
  empty,
}: {
  title: string;
  rows: CandidateRowData[];
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  /** In place of the list when nobody is in it. */
  empty: React.ReactNode;
}) {
  const block = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [open, setOpen] = useState(false);
  /** The window on screen, for the answers that come late. */
  const current = useRef<string | null>(null);
  /** Last row acted on, and the order it was in: it may go away later. */
  const acted = useRef<{ key: string; order: string[] }>({ key: "", order: [] });
  const [drafts, setDrafts] = useState<Record<string, ArrivalDraft>>({});
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const closeToast = useCallback(() => {
    setToast(null);
  }, []);

  const id = opened?.arrival.candidacyId;
  const fresh = rows.flatMap(arrivalOf).find((o) => o.arrival.candidacyId === id);
  const shown = fresh ?? opened;

  const saved = useRef(false);
  const refocus = () => {
    const { key, order } = acted.current;
    // Only what was saved may take the row away later.
    if (!saved.current) acted.current = { key: "", order: [] };
    const own = buttonOf(block, key);
    if (own) own.focus();
    else focusAfter(block, key, order);
  };
  useEffect(() => {
    const { key, order } = acted.current;
    if (!key || document.activeElement !== document.body || buttonOf(block, key)) return;
    acted.current = { key: "", order: [] };
    focusAfter(block, key, order);
  }, [rows]);

  const day = new Date(`${today}T00:00:00.000Z`);
  return (
    <div
      ref={block}
      role="region"
      aria-label="Candidats"
      tabIndex={-1}
      className="min-w-0 rounded-card focus-ring"
    >
      {rows.length === 0 ? (
        empty
      ) : (
        <section aria-labelledby="liste-candidats">
          <Card>
            <div className="flex items-baseline justify-between gap-3">
              <CardTitle id="liste-candidats">{title}</CardTitle>
              <span className="text-small text-ink">{rows.length}</span>
            </div>
            <ul className="mt-3 flex flex-col divide-y divide-line border-t border-line">
              {rows.map((row) => (
                <CandidateRow
                  key={row.card.candidacyId}
                  {...row}
                  today={day}
                  onAct={() => {
                    const [next] = arrivalOf(row);
                    if (!next) return;
                    const { candidacyId } = next.arrival;
                    current.current = candidacyId;
                    saved.current = false;
                    acted.current = { key: candidacyId, order: keysIn(block) };
                    setOpened(next);
                    setOpen(true);
                  }}
                />
              ))}
            </ul>
          </Card>
        </section>
      )}
      {shown && id && (
        <ArrivalDialog
          key={id}
          arrival={shown.arrival}
          reason={shown.reason}
          gone={!fresh}
          goneText={
            rows.some((row) => row.card.candidacyId === id)
              ? "L'étape de cette personne a changé, copie ton texte avant de fermer."
              : undefined
          }
          today={today}
          hint="À rappeler ce jour-là."
          control={{
            open,
            onOpenChange: (next) => {
              if (current.current === id) setOpen(next);
            },
            onCloseAutoFocus: (event) => {
              event.preventDefault();
              refocus();
            },
          }}
          draft={drafts[id]}
          onDraft={(draft) => {
            setDrafts((now) => ({ ...now, [id]: draft }));
          }}
          onSaved={(message) => {
            setDrafts((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== id)));
            setToast((last) => ({ id: (last?.id ?? 0) + 1, message }));
            // A late answer never closes the window opened meanwhile.
            if (current.current !== id) return;
            saved.current = true;
            setOpen(false);
          }}
        />
      )}
      {toast && <Toast key={toast.id} message={toast.message} onClose={closeToast} />}
    </div>
  );
}

function CandidateRow({
  card,
  step,
  today,
  onAct,
}: CandidateRowData & { today: Date; onAct: () => void }) {
  const progress = stageProgress(card.stage);
  return (
    <li
      data-line-key={card.candidacyId}
      // Under 360 px, the button goes below: a name keeps its room.
      className="flex items-center gap-3 max-[22.5rem]:flex-col max-[22.5rem]:items-stretch max-[22.5rem]:gap-0 max-[22.5rem]:pb-3"
    >
      <Link
        href={personHref(card.ref, "arrivee")}
        data-testid="candidate-row"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-inner py-3 text-ink focus-ring hover:bg-band/60"
      >
        <span className="grid min-w-0 flex-1 gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_15rem] md:items-center">
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <span className="max-w-full font-semibold wrap-anywhere">{card.name}</span>
            <Reason card={card} signed={step?.signed ?? false} today={today} />
          </span>
          <span className="flex flex-col gap-1">
            {progress > 0 && (
              <span aria-hidden="true" className="flex max-w-40 gap-[3px]">
                {OPEN_STAGES.map((stage, i) => (
                  <span
                    key={stage}
                    className={cn(
                      "h-1.5 flex-1 rounded-pill",
                      i < progress ? "bg-action" : "bg-band",
                    )}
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
        {!step && <ChevronRight aria-hidden="true" className="size-5 shrink-0" />}
      </Link>
      {step && <StepButton step={step} name={card.name} onAct={onAct} />}
    </li>
  );
}

/** The next step: strong when it is due. */
function StepButton({
  step: { action, due },
  name,
  onAct,
}: {
  step: CandidateStep;
  name: string;
  onAct: () => void;
}) {
  const common = {
    size: "sm",
    variant: due ? "primary" : "soft",
    "aria-label": `${action.label} : ${name}`,
    "data-line-action": "",
    // Above the floating menu when the focus comes to it; as wide as the others on a computer.
    className: "scroll-mb-28 lg:min-w-44",
  } as const;
  return action.type === "link" ? (
    <Button asChild {...common}>
      <Link href={action.href}>{action.label}</Link>
    </Button>
  ) : (
    <Button {...common} aria-haspopup="dialog" onClick={onAct}>
      {action.label}
    </Button>
  );
}

/** Why the candidate is there: the reminder first, then what is left to do. */
function Reason({ card, signed, today }: { card: CandidateCard; signed: boolean; today: Date }) {
  const day = card.followUpAt && formatDayInWords(card.followUpAt, today);
  const atGaia = card.stage === "GAIA";
  const next = atGaia && card.nextAction === DEFAULT_NEXT_ACTIONS.GAIA ? null : card.nextAction;
  return (
    <>
      {card.followUp === "overdue" && day && (
        // On two lines rather than cut, beside the button on a phone.
        <Chip
          tone="danger"
          className="h-auto min-h-7 py-1 whitespace-normal"
        >{`À rappeler depuis le ${day}`}</Chip>
      )}
      {card.followUp === "today" && <Chip tone="warn">À rappeler aujourd&apos;hui</Chip>}
      {signed && <span className="text-small">Dossier signé, à contresigner</span>}
      {atGaia && <span className="text-small">NIVOL à ajouter</span>}
      {next && <span className="max-w-full text-small wrap-anywhere">{next}</span>}
      {card.followUp === "planned" && day && (
        <span className="text-small">{`À rappeler le ${day}`}</span>
      )}
    </>
  );
}
