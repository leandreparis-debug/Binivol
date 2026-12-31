import { ChevronDown } from "lucide-react";
import { DeadlineBar } from "@/components/person/DeadlineBar";
import { DeadlineDot } from "@/components/person/DeadlineDot";
import { personDisplayName } from "@/components/person/PersonName";
import { Chip } from "@/components/ui/Chip";
import { formatDate, formatMonthYear } from "@/lib/dates";
import {
  LANGUAGE_LEVEL_LABELS,
  REFERENCE_CATEGORY_LABELS,
  SKILL_LEVEL_LABELS,
  TRAINING_RESULT_LABELS,
  TRAINING_WISH_STATUS_LABELS,
} from "@/lib/labels";
import { skillLabel, withArticle } from "@/lib/skillLabel";
import { ALERT_RULES } from "@/server/alerts/rules";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { KEEPS_ALIVE } from "@/server/qualification";
import type { QualificationState } from "@/server/trainingSummary";
import { diplomaProposals } from "@/server/services/declaredDiplomas";
import { personProposals } from "@/server/services/dateProposals";
import { personGlance } from "@/server/services/personGlance";
import {
  personAppointments,
  personOverview,
  personTrainings,
  type AppointmentLine,
  type PersonHeader,
  type PersonTrainings,
} from "@/server/services/personProfile";
import { traineePage } from "@/server/services/trainees";
import { appointableFunctions, referenceOptions } from "@/server/services/trainings";
import { isoDay } from "../../../formations/dateText";
import { CancelDialog } from "../../../formations/TrainingForms";
import { RegisterBoard } from "../../../formations/RegisterBoard";
import type { TrainingOption } from "../../../formations/TrainingForms";
import { RemoveWishDialog } from "../../../formations/RegisterForm";
import { ValidateTraining } from "../../../formations/ValidateTraining";
import { pseToCheck } from "../../../parcours/traineeText";
import { DeclaredDiplomas } from "../DeclaredDiplomas";
import { ListEditor } from "../ListEditor";
import { Info, Section } from "../parts";
import { ToHandle } from "../ToHandle";
import {
  AddTrainingDialog,
  AddWishDialog,
  AppointDialog,
  AppointmentLineTools,
} from "../TrainingTabTools";

/**
 * « Formations »: what to handle, valid trainings, functions (`#fonctions`),
 * requests, other skills, then every line. Without `full` (reduced page,
 * `training.read` alone): the trainings and the requests only.
 */
export async function TrainingsTab({
  actor,
  person,
  alertDays,
  full,
  facts,
  day,
}: {
  actor: Actor;
  person: { id: string; firstName: string; lastName: string; usageName: string | null };
  alertDays: number;
  full?: PersonHeader;
  facts: PersonFacts;
  day: Date;
}) {
  const db = getDb();
  const [glance, reduced, options, proposals, track, proposed] = await Promise.all([
    full ? personGlance(db, actor, person.id, facts, day) : null,
    full ? null : personTrainings(db, actor, person.id, facts, alertDays, day),
    referenceOptions(db, { kind: "TRAINING" }),
    diplomaProposals(db, actor, person.id),
    full && can(actor, "trainee.manage", { person: facts }).allowed
      ? traineePage(db, actor, person.id, facts, day)
      : null,
    full ? personProposals(db, actor, person.id, facts) : [],
  ]);
  const data = glance?.trainings ?? reduced;
  if (!data) return null;
  const canWrite = can(actor, "training.write", { person: facts }).allowed;
  const canWish = can(actor, "trainingWish.manage", { person: facts }).allowed;
  const trainings = options.map((o) => ({ id: o.id, code: o.code, label: o.label }));
  const today = isoDay(day);
  const name = personDisplayName(person);
  return (
    <div className="flex flex-col gap-3">
      {full && glance && (
        <ToHandle
          actor={actor}
          person={{ id: person.id, name, entryDate: full.person.entryDate }}
          items={glance.items.filter(
            (i) => i.kind !== "ALERT" || ALERT_RULES[i.code].topic === "training",
          )}
          followUp={null}
          day={day}
          can={{ train: canWrite, completeFollowUp: false, recordB3: false }}
          pseToCheck={track && pseToCheck(track.steps)}
          onTrainings
        />
      )}
      {proposals.length > 0 && <DeclaredDiplomas proposals={proposals} canWrite={canWrite} />}
      <ValidTrainings
        data={data}
        add={canWrite ? { personId: person.id, trainings, today } : null}
      />
      {full?.permissions.readAppointments && (
        <Appointments actor={actor} personId={person.id} facts={facts} day={day} />
      )}
      <Section
        title="Demandes de formation"
        aside={canWish && <AddWishDialog personId={person.id} trainings={trainings} />}
      >
        {data.wishes.length === 0 ? (
          <p>Aucune demande.</p>
        ) : (
          <RegisterBoard>
            <ul className="flex flex-col divide-y divide-line">
              {data.wishes.map((w) => (
                <li
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <Named code={w.code} label={w.label} />
                  <span className="flex flex-wrap items-center gap-2">
                    <Chip>{TRAINING_WISH_STATUS_LABELS[w.status]}</Chip>
                    {canWish && w.alreadyHeld && (
                      <RemoveWishDialog
                        wishId={w.id}
                        name={name}
                        code={skillLabel(w.code, w.label)}
                        held
                      />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </RegisterBoard>
        )}
      </Section>
      {proposed.length > 0 && (
        <Section title="Dates proposées">
          <ul className="flex flex-col divide-y divide-line">
            {proposed.map((p) => (
              <li key={p.id} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0">
                <span className="wrap-anywhere">{p.text}</span>
                <span className="text-small">{`Par mail, noté le ${formatDate(p.at)} par ${p.author}`}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {full && (
        <OtherSkills
          actor={actor}
          personId={person.id}
          facts={facts}
          alertDays={alertDays}
          editable={full.permissions.update}
          day={day}
        />
      )}
      <AllLines
        groups={data.groups}
        name={name}
        today={today}
        canWrite={canWrite}
        // Nothing else shows them on the reduced page.
        open={!full}
      />
    </div>
  );
}

/** A name in bold, another one under it. */
/** The name of a skill, then its label when it says more. */
function Named({ code, label }: { code: string; label: string }) {
  const name = skillLabel(code, label);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="font-semibold wrap-anywhere">{name}</span>
      {label !== name && <span className="text-small wrap-anywhere">{label}</span>}
    </span>
  );
}

/** The line that opens a folded list, with its number of lines. */
function Summary({ children }: { children: React.ReactNode }) {
  return (
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-inner font-semibold focus-ring [&::-webkit-details-marker]:hidden">
      <span className="min-w-0">{children}</span>
      <ChevronDown
        aria-hidden="true"
        className="size-5 shrink-0 group-open:rotate-180 motion-safe:transition-transform"
      />
    </summary>
  );
}

/** What decides of a line: its own day, or the other training it is held through. */
function obtainedText(q: QualificationState): string {
  if (q.via)
    return `Par ${withArticle(q.via)}${q.obtainedAt ? ` du ${formatDate(q.obtainedAt)}` : ""}`;
  if (!q.obtainedAt) return "Date d'obtention inconnue";
  return `${q.withoutBase ? "Faite" : "Obtenue"} en ${formatMonthYear(q.obtainedAt)}`;
}

/**
 * « Formations valides », with their deadline, under the summary of everything
 * held. A yearly course without the training it keeps alive is there too,
 * without a deadline (`KEEPS_ALIVE`).
 */
function ValidTrainings({
  data,
  add,
}: {
  data: PersonTrainings;
  /** For « Ajouter une formation », with the right to write. */
  add: { personId: string; trainings: TrainingOption[]; today: string } | null;
}) {
  // Worth another training: told for a yearly course, which has a deadline. A PSE2 is one line.
  const valid = data.qualifications.filter(
    (q) => q.deadline !== "expired" && !q.due && (!q.via || q.code in KEEPS_ALIVE),
  );
  const deadline = (q: QualificationState) => {
    if (q.withoutBase) {
      const code = KEEPS_ALIVE[q.code]?.base ?? "";
      const base = add?.trainings.find((t) => t.code === code);
      const text = `${base ? skillLabel(base.code, base.label) : code} à vérifier`;
      return add && base ? (
        <AddTrainingDialog {...add} missing={{ referenceId: base.id, text }} />
      ) : (
        <span className="text-small">{text}</span>
      );
    }
    if (q.expiresAt) return <DeadlineDot deadline={q.deadline} date={q.expiresAt} />;
    return (
      <span className="text-small">{q.obtainedAt ? "Sans échéance" : "Échéance inconnue"}</span>
    );
  };
  return (
    <Section title="Formations valides" aside={add && <AddTrainingDialog {...add} />}>
      {data.qualifications.length > 0 && <DeadlineBar counts={data.counts} className="mb-4" />}
      {valid.length === 0 ? (
        <p>Aucune formation valide.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {valid.map((q) => (
            <li
              key={q.referenceId}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 last:pb-0"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <Named code={q.code} label={q.label} />
                <span className="text-small">{obtainedText(q)}</span>
              </span>
              {deadline(q)}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Every line, cancelled ones included, folded by category. */
function AllLines({
  groups,
  name,
  today,
  canWrite,
  open,
}: {
  groups: PersonTrainings["groups"];
  name: string;
  today: string;
  canWrite: boolean;
  open: boolean;
}) {
  return (
    <Section title="Toutes les formations" tabIndex={-1} data-focus-after="" className="focus-ring">
      {groups.length === 0 && <p>Aucune formation suivie.</p>}
      {groups.map(({ category, lines }) => (
        <details key={category} open={open} className="group">
          <Summary>
            {REFERENCE_CATEGORY_LABELS[category]} ({lines.length})
          </Summary>
          <ul className="flex flex-col divide-y divide-line pb-3">
            {lines.map((line) => (
              <li key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <Named code={line.code} label={line.label} />
                  <span className="text-small">
                    {TRAINING_RESULT_LABELS[line.result]}
                    {line.cancelled && ", annulée"}
                    {", "}
                    {line.date ? formatDate(line.date) : "date inconnue"}
                    {line.place && `, ${line.place}`}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {line.deadline &&
                    (line.deadline === "none" && line.date ? (
                      <span className="text-small">Sans échéance</span>
                    ) : (
                      <DeadlineDot deadline={line.deadline} date={line.expiresAt} />
                    ))}
                  {canWrite && line.pending && (
                    <ValidateTraining
                      recordId={line.id}
                      code={line.code}
                      name={name}
                      start={line.date && isoDay(line.date)}
                      day={line.lastDay && isoDay(line.lastDay)}
                      today={today}
                      comesBack={line.comesBackAfterMiss}
                    />
                  )}
                  {canWrite && !line.cancelled && (
                    <CancelDialog
                      id={line.id}
                      label={`${line.code}${line.date ? ` du ${formatDate(line.date)}` : ""}`}
                      seen={{ result: line.result, date: line.date && isoDay(line.date) }}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </Section>
  );
}

function AppointmentList({
  lines,
  editable = [],
  today = "",
}: {
  lines: AppointmentLine[];
  /** Codes of the functions the actor may appoint to (end, cancel). */
  editable?: string[];
  today?: string;
}) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {lines.map((a) => (
        <li key={a.id} className="flex flex-col gap-0.5 py-3 first:pt-0">
          <Named code={a.code} label={a.label} />
          <span className="text-small">
            {a.startDate ? `Depuis le ${formatDate(a.startDate)}` : "Date de début inconnue"}
            {a.endDate && `, fin le ${formatDate(a.endDate)}`}
            {a.authorizedBy && `, autorisée par ${a.authorizedBy}`}
            {a.decisionRef && `, ${a.decisionRef}`}
          </span>
          {a.cancelledAt && (
            <span className="text-small">
              Annulée le {formatDate(a.cancelledAt)}
              {a.cancelReason && ` : ${a.cancelReason}`}
            </span>
          )}
          {!a.cancelledAt && editable.includes(a.code) && (
            <AppointmentLineTools id={a.id} label={`${a.code} — ${a.label}`} today={today} />
          )}
        </li>
      ))}
    </ul>
  );
}

/** « Fonctions »: active ones, then past and cancelled ones, folded. */
async function Appointments({
  actor,
  personId,
  facts,
  day,
}: {
  actor: Actor;
  personId: string;
  facts: PersonFacts;
  day: Date;
}) {
  const db = getDb();
  const [data, functions] = await Promise.all([
    personAppointments(db, actor, personId, facts, day),
    appointableFunctions(db, actor, facts),
  ]);
  const today = isoDay(day);
  const editable = functions.map((f) => f.code);
  return (
    <Section
      id="fonctions"
      title="Fonctions"
      className="scroll-mt-4"
      aside={
        functions.length > 0 && (
          <AppointDialog
            personId={personId}
            functions={functions.map((f) => ({ id: f.id, code: f.code, label: f.label }))}
            today={today}
          />
        )
      }
    >
      {data.active.length === 0 ? (
        <p>Aucune fonction active.</p>
      ) : (
        <AppointmentList lines={data.active} editable={editable} today={today} />
      )}
      {data.past.length > 0 && (
        <details className="group">
          <Summary>Fonctions passées ({data.past.length})</Summary>
          <AppointmentList lines={data.past} editable={editable} today={today} />
        </details>
      )}
      {data.cancelled.length > 0 && (
        <details className="group">
          <Summary>Nominations annulées ({data.cancelled.length})</Summary>
          <AppointmentList lines={data.cancelled} />
        </details>
      )}
    </Section>
  );
}

/** « Autres compétences »: annexes, skills, languages, licences, declared diplomas. */
async function OtherSkills({
  actor,
  personId,
  facts,
  alertDays,
  editable,
  day,
}: {
  actor: Actor;
  personId: string;
  facts: PersonFacts;
  alertDays: number;
  editable: boolean;
  day: Date;
}) {
  const overview = await personOverview(getDb(), actor, personId, facts, alertDays, day);
  return (
    <Section title="Autres compétences">
      <div className="flex flex-col gap-5">
        <section aria-label="Compétences annexes" className="flex flex-col gap-1">
          <h3 className="text-small font-medium text-muted">Compétences annexes</h3>
          <ListEditor
            kind="annex"
            personId={personId}
            editable={editable}
            entries={overview.annexes.map((a) => ({
              id: a.id,
              title: a.code,
              detail: a.label,
              values: {
                code: a.code,
                label: a.label ?? "",
                validUntil: a.validUntil?.toISOString().slice(0, 10) ?? "",
              },
              deadline: { value: a.deadline, date: a.validUntil },
            }))}
          />
        </section>
        <section aria-label="Compétences" className="flex flex-col gap-1">
          <h3 className="text-small font-medium text-muted">Compétences</h3>
          <ListEditor
            kind="skill"
            personId={personId}
            editable={editable}
            entries={overview.skills.map((s) => ({
              id: s.id,
              title: s.label,
              detail: s.level && SKILL_LEVEL_LABELS[s.level],
              values: { label: s.label, level: s.level ?? "" },
            }))}
          />
        </section>
        <section aria-label="Langues" className="flex flex-col gap-1">
          <h3 className="text-small font-medium text-muted">Langues</h3>
          <ListEditor
            kind="language"
            personId={personId}
            editable={editable}
            entries={overview.languages.map((l) => ({
              id: l.id,
              title: l.label,
              detail: l.level && LANGUAGE_LEVEL_LABELS[l.level],
              values: { label: l.label, level: l.level ?? "" },
            }))}
          />
        </section>
        <section aria-label="Permis" className="flex flex-col gap-1">
          <h3 className="text-small font-medium text-muted">Permis de conduire</h3>
          <ListEditor
            kind="license"
            personId={personId}
            editable={editable}
            entries={overview.licenses.map((l) => ({
              id: l.id,
              title: l.category,
              values: { category: l.category },
            }))}
          />
        </section>

        {overview.declaredDiplomas.length > 0 && (
          <dl>
            <Info label="Diplômes déclarés">{overview.declaredDiplomas.join(", ")}</Info>
          </dl>
        )}
      </div>
    </Section>
  );
}
