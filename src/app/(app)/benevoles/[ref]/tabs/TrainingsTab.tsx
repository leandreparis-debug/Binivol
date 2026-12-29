import { DeadlineBar } from "@/components/person/DeadlineBar";
import { DeadlineDot } from "@/components/person/DeadlineDot";
import { personDisplayName } from "@/components/person/PersonName";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { formatDate } from "@/lib/dates";
import {
  LANGUAGE_LEVEL_LABELS,
  REFERENCE_CATEGORY_LABELS,
  SKILL_LEVEL_LABELS,
  TRAINING_RESULT_LABELS,
  TRAINING_WISH_STATUS_LABELS,
} from "@/lib/labels";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { diplomaProposals } from "@/server/services/declaredDiplomas";
import {
  personAppointments,
  personOverview,
  personTrainings,
  type AppointmentLine,
  type PersonHeader,
} from "@/server/services/personProfile";
import { appointableFunctions, referenceOptions } from "@/server/services/trainings";
import { isoDay } from "../../../formations/dateText";
import { CancelDialog } from "../../../formations/TrainingForms";
import { ValidateTraining } from "../../../formations/ValidateTraining";
import { DeclaredDiplomas } from "../DeclaredDiplomas";
import { ListEditor } from "../ListEditor";
import { Info, Mono, Section } from "../parts";
import {
  AddTrainingDialog,
  AddWishDialog,
  AppointDialog,
  AppointmentLineTools,
} from "../TrainingTabTools";

/**
 * « Formations »: trainings, requests, functions (`#fonctions`) and other
 * skills. Without `full` (reduced page, `training.read` alone): the trainings
 * and the requests only.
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
  const [data, options, proposals] = await Promise.all([
    personTrainings(db, actor, person.id, facts, alertDays, day),
    referenceOptions(db, { kind: "TRAINING" }),
    diplomaProposals(db, actor, person.id),
  ]);
  const canWrite = can(actor, "training.write", { person: facts }).allowed;
  const canWish = can(actor, "trainingWish.manage", { person: facts }).allowed;
  const trainings = options.map((o) => ({ id: o.id, code: o.code, label: o.label }));
  const todayIso = day.toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-6">
      {(canWrite || canWish) && (
        <div className="flex flex-wrap gap-2">
          {canWrite && (
            <AddTrainingDialog personId={person.id} trainings={trainings} today={todayIso} />
          )}
          {canWish && <AddWishDialog personId={person.id} trainings={trainings} />}
        </div>
      )}
      {proposals.length > 0 && <DeclaredDiplomas proposals={proposals} canWrite={canWrite} />}
      <Card>
        <CardHeader>
          <CardTitle as="h2">Qualifications détenues</CardTitle>
        </CardHeader>
        <CardContent>
          {data.qualifications.length === 0 ? (
            <p className="text-body text-muted">Aucune formation validée.</p>
          ) : (
            <DeadlineBar counts={data.counts} />
          )}
        </CardContent>
      </Card>
      {data.groups.length === 0 && <p className="text-body text-muted">Aucune formation suivie.</p>}
      {data.groups.map((group) => (
        <Card
          key={group.category}
          role="group"
          aria-label={REFERENCE_CATEGORY_LABELS[group.category]}
          tabIndex={-1}
          data-focus-after=""
          className="focus-ring"
        >
          <CardHeader>
            <CardTitle as="h2">{REFERENCE_CATEGORY_LABELS[group.category]}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-line">
              {group.lines.map((line) => (
                <li
                  key={line.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-body text-ink">
                      <Mono>{line.code}</Mono> — {line.label}
                    </span>
                    <span className="text-small text-ink-2">
                      {TRAINING_RESULT_LABELS[line.result]}
                      {line.cancelled && ", annulée"}
                      {", "}
                      {line.date ? <Mono>{formatDate(line.date)}</Mono> : "date inconnue"}
                      {line.place && `, ${line.place}`}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {line.deadline &&
                      (line.deadline === "none" && line.date ? (
                        <span className="text-small text-ink-2">Sans échéance</span>
                      ) : (
                        <DeadlineDot deadline={line.deadline} date={line.expiresAt} />
                      ))}
                    {canWrite && line.pending && (
                      <ValidateTraining
                        recordId={line.id}
                        code={line.code}
                        name={personDisplayName(person)}
                        start={line.date && isoDay(line.date)}
                        day={line.lastDay && isoDay(line.lastDay)}
                        today={todayIso}
                        comesBack={line.comesBackAfterMiss}
                      />
                    )}
                    {canWrite && !line.cancelled && (
                      <CancelDialog
                        id={line.id}
                        label={`${line.code}${line.date ? ` du ${formatDate(line.date)}` : ""}`}
                      />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle as="h2">Demandes de formation</CardTitle>
        </CardHeader>
        <CardContent>
          {data.wishes.length === 0 ? (
            <p className="text-body text-muted">Aucune demande.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {data.wishes.map((w) => (
                <li key={w.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="text-body text-ink">
                    <Mono>{w.code}</Mono> — {w.label}
                  </span>
                  <span className="text-small text-ink-2">
                    {TRAINING_WISH_STATUS_LABELS[w.status]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {full && (
        <>
          {full.permissions.readAppointments && (
            <Appointments actor={actor} personId={person.id} facts={facts} day={day} />
          )}
          <OtherSkills
            actor={actor}
            personId={person.id}
            facts={facts}
            alertDays={alertDays}
            editable={full.permissions.update}
            day={day}
          />
        </>
      )}
    </div>
  );
}

function AppointmentList({
  title,
  lines,
  empty,
  editable = [],
  today = "",
}: {
  title: string;
  lines: AppointmentLine[];
  empty: string;
  /** Codes of the functions the actor may appoint to (end, cancel). */
  editable?: string[];
  today?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {lines.length === 0 ? (
          <p className="text-body text-muted">{empty}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {lines.map((a) => (
              <li key={a.id} className="flex flex-col gap-0.5 py-3">
                <span className="text-body text-ink">
                  <Mono>{a.code}</Mono> — {a.label}
                </span>
                <span className="text-small text-ink-2">
                  {a.startDate ? (
                    <>
                      Depuis le <Mono>{formatDate(a.startDate)}</Mono>
                    </>
                  ) : (
                    "Date de début inconnue"
                  )}
                  {a.endDate && (
                    <>
                      {", "}
                      fin le <Mono>{formatDate(a.endDate)}</Mono>
                    </>
                  )}
                  {a.authorizedBy && `, autorisée par ${a.authorizedBy}`}
                  {a.decisionRef && (
                    <>
                      {", "}
                      <Mono>{a.decisionRef}</Mono>
                    </>
                  )}
                </span>
                {a.cancelledAt && (
                  <span className="text-small text-danger-ink">
                    Annulée le <Mono>{formatDate(a.cancelledAt)}</Mono>
                    {a.cancelReason && ` : ${a.cancelReason}`}
                  </span>
                )}
                {!a.cancelledAt && editable.includes(a.code) && (
                  <AppointmentLineTools id={a.id} label={`${a.code} — ${a.label}`} today={today} />
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** « Fonctions »: active, past and cancelled ones. */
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
  const todayIso = day.toISOString().slice(0, 10);
  const editable = functions.map((f) => f.code);
  return (
    <section id="fonctions" aria-label="Fonctions" className="flex scroll-mt-4 flex-col gap-6">
      {functions.length > 0 && (
        <AppointDialog
          personId={personId}
          functions={functions.map((f) => ({ id: f.id, code: f.code, label: f.label }))}
          today={todayIso}
        />
      )}
      <AppointmentList
        title="Fonctions actives"
        lines={data.active}
        empty="Aucune fonction active."
        editable={editable}
        today={todayIso}
      />
      <AppointmentList
        title="Fonctions passées"
        lines={data.past}
        empty="Aucune fonction passée."
        editable={editable}
        today={todayIso}
      />
      <AppointmentList
        title="Nominations annulées"
        lines={data.cancelled}
        empty="Aucune nomination annulée."
      />
    </section>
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
