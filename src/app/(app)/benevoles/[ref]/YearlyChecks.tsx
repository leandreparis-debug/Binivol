"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useRef, useState, useTransition } from "react";
import type { YearlyCheckKind } from "@/generated/prisma/enums";
import { FormMessage, guarded, useFormAction } from "@/components/person/useFormAction";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { formatDate } from "@/lib/dates";
import { yearlyCheckLabel } from "@/lib/labels";
import { B3_BOX_ID } from "@/lib/personTabs";
import type { ActionResult } from "@/server/actions/defineAction";
import type { YearlyChecks } from "@/server/services/yearlyChecks";
import { setMinorSupervisorAction } from "./actions";
import { setYearlyCheckAction } from "./followUpActions";
import { Section } from "./parts";

/** A box saved as soon as it is touched. `children`: what belongs to it, while it is ticked. */
function TickBox({
  id,
  ticked,
  label,
  hint,
  save,
  children,
}: {
  id?: string;
  ticked: boolean;
  label: string;
  hint?: string | undefined;
  save: (checked: boolean) => Promise<ActionResult<null>>;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [checked, setChecked] = useOptimistic(ticked);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col">
      <Checkbox
        id={id}
        checked={checked}
        label={label}
        {...(ticked && checked && hint && { hint })}
        onChange={(event) => {
          // Not disabled meanwhile: the box keeps the focus.
          if (pending) return;
          const next = event.target.checked;
          setError(null);
          start(async () => {
            setChecked(next);
            const result = await guarded(() => save(next));
            if (!result.ok) setError(result.error);
            router.refresh();
          });
        }}
      />
      {error && (
        <p role="alert" className="px-2 text-small font-medium text-danger-ink">
          {error}
        </p>
      )}
      {ticked && checked && children}
    </div>
  );
}

function YearBox({
  personId,
  kind,
  checks,
  id,
}: {
  personId: string;
  kind: YearlyCheckKind;
  checks: YearlyChecks;
  id?: string;
}) {
  const { year } = checks;
  const tick = checks[kind];
  return (
    <TickBox
      {...(id && { id })}
      ticked={tick !== null}
      label={yearlyCheckLabel(kind, year)}
      hint={
        tick
          ? tick.by
            ? `Coché par ${tick.by} le ${formatDate(tick.on)}`
            : `Noté le ${formatDate(tick.on)}`
          : undefined
      }
      save={(checked) => setYearlyCheckAction({ personId, kind, year, checked })}
    />
  );
}

/**
 * « Encadre des mineurs » and, under it only when ticked, « B3 vu »; then « Autorisation de
 * conduite », for everybody. The last two are to tick again each civil year (ADR-092).
 */
export function YearlyChecksCard({ personId, checks }: { personId: string; checks: YearlyChecks }) {
  return (
    <Section title="Vérifications de l'année">
      <div className="-mx-2 flex flex-col gap-1">
        <TickBox
          ticked={checks.minors}
          label="Encadre des mineurs"
          save={(supervises) => setMinorSupervisorAction({ personId, supervises })}
        >
          <div className="ml-9 flex flex-col">
            <YearBox id={B3_BOX_ID} personId={personId} kind="B3" checks={checks} />
            <p className="px-2 text-small">Binivole ne garde ni le B3, ni son résultat.</p>
          </div>
        </TickBox>
        <YearBox personId={personId} kind="DRIVING" checks={checks} />
      </div>
    </Section>
  );
}

/**
 * « B3 vu » on a line of « À traiter » or « À corriger »: the same tick, in one touch. The line goes
 * away once it is saved, so the focus goes to the block around it (`data-focus-after`).
 */
export function B3SeenButton({
  personId,
  year,
  name,
  variant,
  onSeen,
}: {
  personId: string;
  year: number;
  /** When the lines around do not say whose B3 it is. */
  name?: string;
  variant?: ButtonProps["variant"];
  onSeen?: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const { pending, feedback, run } = useFormAction<null>();
  return (
    <span className="flex flex-col items-end gap-1">
      <Button
        ref={button}
        size="sm"
        variant={variant}
        loading={pending}
        disabled={false}
        aria-label={name}
        onClick={() => {
          if (pending) return;
          run(() => setYearlyCheckAction({ personId, kind: "B3", year, checked: true }), {
            onSuccess: () => {
              button.current
                ?.closest<HTMLElement>("[data-focus-after]")
                ?.focus({ preventScroll: true });
              onSeen?.();
            },
          });
        }}
      >
        B3 vu
      </Button>
      <FormMessage feedback={feedback} />
    </span>
  );
}
