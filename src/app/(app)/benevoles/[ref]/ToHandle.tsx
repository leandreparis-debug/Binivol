import Link from "next/link";
import type { FollowUpKind } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/dates";
import { FOLLOW_UP_KIND_LABELS } from "@/lib/labels";
import { skillLabel } from "@/lib/skillLabel";
import { ALERT_RULES, type AlertCode } from "@/server/alerts/rules";
import { getDb } from "@/server/db";
import type { HandleItem } from "@/server/personGlance";
import type { Actor } from "@/server/policy/types";
import type { TrainingLine } from "@/server/services/personProfile";
import { PSE_CODES } from "@/server/services/trainees";
import { trainingDates } from "@/server/services/trainingDates";
import { nextAnniversary } from "@/server/statusRules";
import { isoDay, knownDates, needReasonText, pseMissingText } from "../../formations/dateText";
import { RegisterPersonDialog } from "../../formations/RegisterPersonDialog";
import { ValidateTraining } from "../../formations/ValidateTraining";
import { CompleteFollowUpDialog } from "./FollowUpTools";
import { Section } from "./parts";
import { B3SeenButton } from "./YearlyChecks";

/** Alerts corrected by a form of « Toutes les actions »: its name. */
const IN_MENU: Partial<Record<AlertCode, string>> = {
  NIVOL_INVALID: "Corriger le NIVOL",
  PAUSE_RETURN_PASSED: "Changer le statut",
};

export interface ToHandleProps {
  actor: Actor;
  person: { id: string; name: string; entryDate: Date | null };
  items: HandleItem[];
  /** The open point, for « Faire le point ». */
  followUp: { id: string; kind: FollowUpKind; date: Date | null } | null;
  day: Date;
  can: { train: boolean; completeFollowUp: boolean; recordB3: boolean };
  /** Registered for the PSE while a step is missing: said on the line of the PSE. */
  pseToCheck?: string | null;
  /** The common core of the PSE has things to do, told in its own card. */
  pseCoreLeft?: boolean;
  /** In « Formations »: an alert that leads to this very tab has no link. */
  onTrainings?: boolean;
}

const linkClasses =
  "inline-flex min-h-11 items-center rounded-inner px-2 font-semibold underline underline-offset-4 focus-ring";

/** The first day, as on the page of a trainee; over once the last one is past. */
function plannedText({ date, lastDay }: TrainingLine, today: Date): string {
  if (!date || !lastDay) return "Date inconnue, à confirmer";
  return `Prévue le ${formatDate(date)}${lastDay < today ? ", résultat à saisir" : ""}`;
}

function toConfirmText({ date }: TrainingLine): string {
  return `À confirmer, ${date ? `date du ${formatDate(date)}` : "date inconnue"}`;
}

/** « À traiter »: one line per thing to do, each with the button that does it. */
export async function ToHandle({
  actor,
  person,
  items: all,
  followUp,
  day,
  can,
  pseToCheck = null,
  pseCoreLeft = false,
  onTrainings = false,
}: ToHandleProps) {
  const today = isoDay(day);
  const pseLine = all.find((i) => i.kind === "VALIDATE" && PSE_CODES.includes(i.line.code));
  // Before its last day, a date is not something to do (ADR-103), unless the registration is to check.
  const items = all.filter(
    (i) =>
      i.kind !== "VALIDATE" ||
      !i.line.lastDay ||
      i.line.lastDay <= day ||
      (pseToCheck !== null && i === pseLine),
  );
  const registering = can.train && items.some((i) => i.kind === "REGISTER" && !i.blocked);
  const upcoming = registering ? (await trainingDates(getDb(), actor, day)).upcoming : [];

  const row = (item: HandleItem): { title: string; texts: string[]; tool: React.ReactNode } => {
    if (item.kind === "VALIDATE") {
      const { line } = item;
      const training = skillLabel(line.code, line.label);
      return {
        title: training,
        texts: [
          item.toConfirm ? toConfirmText(line) : plannedText(line, day),
          ...(pseToCheck && item === pseLine ? [pseToCheck] : []),
        ],
        tool: can.train && (
          <ValidateTraining
            recordId={line.id}
            code={training}
            name={person.name}
            start={line.date && isoDay(line.date)}
            day={line.lastDay && isoDay(line.lastDay)}
            today={today}
            comesBack={line.comesBackAfterMiss}
          />
        ),
      };
    }
    if (item.kind === "REGISTER") {
      const code = skillLabel(item.code, item.label);
      return {
        title: code,
        texts: [
          ...(item.reasons.length > 0 ? item.reasons : [{ kind: "CORE_MODULE" as const }]).map(
            needReasonText,
          ),
          ...(item.blocked ? [pseMissingText(item.blocked)] : []),
        ],
        tool: can.train && !item.blocked && (
          <RegisterPersonDialog
            personId={person.id}
            name={person.name}
            training={{ ...item, code }}
            dates={knownDates(upcoming, item.referenceId, day)}
          />
        ),
      };
    }
    const form = IN_MENU[item.code];
    return {
      title: item.label,
      texts: [
        item.message,
        ...(form ? [`À corriger dans « Toutes les actions », « ${form} ».`] : []),
      ],
      tool: form ? null : alertTool(item),
    };
  };

  const alertTool = (item: Extract<HandleItem, { kind: "ALERT" }>) => {
    if (item.code === "FOLLOW_UP_OVERDUE" && followUp) {
      return (
        can.completeFollowUp && (
          <CompleteFollowUpDialog
            short
            followUpId={followUp.id}
            label={FOLLOW_UP_KIND_LABELS[followUp.kind]}
            today={today}
            suggestedNext={isoDay(nextAnniversary(person.entryDate, day))}
          />
        )
      );
    }
    if (item.code === "B3_DUE") {
      return can.recordB3 && <B3SeenButton personId={person.id} year={day.getUTCFullYear()} />;
    }
    if (onTrainings && ALERT_RULES[item.code].place === "formations") return null;
    return (
      <Link
        href={item.code === "PURGE_DUE" ? "/admin/purge" : item.href}
        aria-label={`Voir : ${item.label}`}
        className={linkClasses}
      >
        Voir
      </Link>
    );
  };

  return (
    <Section title="À traiter" tabIndex={-1} data-focus-after="" className="focus-ring">
      {items.length === 0 ? (
        <p>{pseCoreLeft ? "Il reste seulement le tronc commun PSE." : "Rien à traiter."}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {items.map((item) => {
            const { title, texts, tool } = row(item);
            return (
              <li
                key={
                  item.kind === "VALIDATE"
                    ? item.line.id
                    : item.kind === "REGISTER"
                      ? item.referenceId
                      : `${item.code}-${item.message}`
                }
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-semibold">{title}</span>
                  {texts.map((text) => (
                    <span key={text} className="text-small wrap-anywhere">
                      {text}
                    </span>
                  ))}
                </span>
                {tool && <span className="shrink-0">{tool}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
