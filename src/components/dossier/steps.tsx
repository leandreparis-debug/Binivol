"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field, fieldErrorClasses, Input } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import type { DiplomaCatalogItem } from "@/lib/diplomas";
import { ACTIVITY_OPTIONS, LICENSE_OPTIONS, type DossierAttachmentKind } from "@/lib/dossierForms";
import {
  declaredCrf,
  DOSSIER_STEP_LABELS,
  LIMITS,
  stepState,
  type DossierDraft,
  type DossierIssue,
  type DossierStep,
} from "@/lib/dossierSchema";
import type { AddressSuggestion } from "@/lib/geo";
import { DOCUMENT_KIND_LABELS } from "@/lib/labels";
import type { SuggestAddress } from "./AddressCombobox";
import { displayValue, fieldId, fieldValue, STEP_FIELDS, STEP_MORE, type FieldDef } from "./config";
import { DiplomaPicker } from "./DiplomaPicker";
import {
  DeclaredField,
  MultiChoice,
  YesNo,
  uploadText,
  type AttachmentView,
  type UploadState,
} from "./fields";

type Crf = NonNullable<DossierDraft["crf"]>;
type Profile = NonNullable<DossierDraft["profile"]>;

export interface StepProps {
  draft: DossierDraft;
  errorOf: (field: string) => string | undefined;
}

/** First screen: the steps with a word each, each one opening its step. */
export function HomeStep({
  steps,
  draft,
  issues,
  onSite,
  hasWarnings,
  onGoTo,
}: {
  /** The numbered steps. */
  steps: readonly DossierStep[];
  draft: DossierDraft;
  issues: readonly DossierIssue[];
  onSite: boolean;
  hasWarnings: boolean;
  onGoTo: (step: DossierStep) => void;
}) {
  const word = (step: DossierStep) => {
    const { state, missing } = stepState(step, draft, issues);
    if (state === "done") return "Complet";
    if (state === "missing") return `${String(missing)} à compléter`;
    return step === "profil" ? "Facultatif" : "À remplir";
  };
  return (
    <>
      <p className="text-body text-ink-2">Remplis ton dossier pour rejoindre la Croix-Rouge.</p>
      {hasWarnings && (
        <p role="status" className="rounded-inner bg-warn-soft p-3 text-small text-warn-ink">
          Une partie de tes réponses précédentes n&apos;a pas pu être reprise : vérifie chaque
          étape.
        </p>
      )}
      <ol aria-label="Étapes du dossier" className="flex flex-col">
        {steps.map((step, i) => {
          const text = word(step);
          const done = text === "Complet";
          return (
            <li key={step} className="border-b border-line">
              <button
                type="button"
                className="flex min-h-18 w-full press cursor-pointer items-center gap-3.5 rounded-inner py-2 text-left text-ink focus-ring hover:bg-veil"
                onClick={() => {
                  onGoTo(step);
                }}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-pill text-body font-bold",
                    done ? "bg-action" : "bg-band",
                  )}
                >
                  {done ? <Check className="size-5" strokeWidth={3} /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body font-semibold">
                    {DOSSIER_STEP_LABELS[step]} <span className="sr-only">:</span>
                  </span>{" "}
                  <span className="text-small text-muted">{text}</span>
                </span>
                <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <p className="text-small text-muted">
        {onSite
          ? "Tout s'enregistre au fur et à mesure."
          : "Tout s'enregistre au fur et à mesure. Tu peux arrêter et reprendre avec le même lien, jusqu'à l'envoi."}
      </p>
    </>
  );
}

/**
 * The declared fields of a simple step. The secondary ones are folded, unless
 * one already holds a value; once shown, they stay (clearing a field must not
 * take it away from under the fingers).
 */
export function FieldsStep({
  step,
  fields,
  draft,
  today,
  errorOf,
  onText,
  suggest,
  onPick,
}: StepProps & {
  step: DossierStep;
  fields: readonly FieldDef[];
  today: string;
  onText: (def: FieldDef, value: string) => void;
  suggest: SuggestAddress;
  onPick: (def: FieldDef, suggestion: AddressSuggestion) => void;
}) {
  const secondary = fields.filter((f) => f.secondary);
  const [open, setOpen] = useState(() =>
    secondary.some((def) => fieldValue(draft, def).trim() !== ""),
  );
  const first = secondary[0];
  const firstId = first && fieldId(first.section, first.name);
  // With the fields on screen, not a frame later: the person may already be typing.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (firstId) document.getElementById(firstId)?.focus();
  }, [open, firstId]);
  const more = STEP_MORE[step];
  return (
    <div className="flex flex-col gap-5">
      {(open ? fields : fields.filter((f) => !f.secondary)).map((def) => (
        <DeclaredField
          key={`${def.section}.${def.name}`}
          def={def}
          draft={draft}
          today={today}
          error={errorOf(def.name)}
          onChange={(value) => {
            onText(def, value);
          }}
          suggest={suggest}
          onPick={(suggestion) => {
            onPick(def, suggestion);
          }}
        />
      ))}
      {!open && more && first && (
        <AddButton
          onClick={() => {
            setOpen(true);
          }}
        >
          {more}
        </AddButton>
      )}
    </div>
  );
}

function AddButton({
  children,
  onClick,
  disabled,
}: {
  children: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="soft"
      leftIcon={<Plus className="size-4" />}
      onClick={onClick}
      disabled={disabled}
      className="self-start"
    >
      {children}
    </Button>
  );
}

/** A short list of rows (diplomas, languages, skills), each with « Retirer ». */
function Rows({
  title,
  hint,
  rows,
  max,
  add,
  children,
  removeLabel,
  onAdd,
  onRemove,
}: {
  title: string;
  hint?: string;
  rows: number;
  max: number;
  /** Text of the button. */
  add: string;
  children: (index: number) => React.ReactNode;
  removeLabel: (index: number) => string;
  onAdd: () => void;
  onRemove: (index: number) => void;
}) {
  const titleId = `rows-${useId()}`;
  return (
    <section className="flex flex-col gap-3" aria-labelledby={titleId}>
      <div className="flex flex-col gap-0.5">
        <h3 id={titleId} className="text-body font-semibold text-ink">
          {title}
        </h3>
        {hint && <p className="text-small text-muted">{hint}</p>}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">{children(i)}</div>
          <IconButton
            aria-label={removeLabel(i)}
            type="button"
            onClick={() => {
              onRemove(i);
            }}
          >
            <Trash2 className="size-5" />
          </IconButton>
        </div>
      ))}
      {rows < max && <AddButton onClick={onAdd}>{add}</AddButton>}
    </section>
  );
}

/**
 * Step « Ton profil », all optional: wished activities, already a volunteer,
 * diplomas, licence categories, work, languages and skills. Levels, years and
 * issuers of an older draft stay in the data, unseen, and are dropped at
 * sending.
 */
export function ProfileStep({
  draft,
  errorOf,
  onCrf,
  onProfile,
  catalog,
}: StepProps & {
  onCrf: (patch: Partial<Crf>) => void;
  onProfile: (patch: Partial<Profile>) => void;
  /** Catalogue of diplomas (setting `DECLARED_DIPLOMA_CATALOG`). */
  catalog: readonly DiplomaCatalogItem[];
}) {
  const crf = draft.crf ?? {};
  const p = draft.profile ?? {};
  const activities = crf.activities ?? [];
  const skills = p.skills ?? [];
  const languages = p.languages ?? [];
  const diplomas = p.diplomas ?? [];
  const without = <T,>(list: readonly T[], index: number) => list.filter((_, j) => j !== index);
  // A choice no longer offered stays listed while the draft holds it, so it can be unticked.
  const offered: readonly string[] = ACTIVITY_OPTIONS;
  const kept = activities.filter((a) => !offered.includes(a));
  // Whatever is declared is checked at sending: it must be on screen, even
  // without « Oui ». `typed` keeps the fields while one is being cleared.
  const [typed, setTyped] = useState(false);
  const declared = declaredCrf(draft);
  const showCrf =
    crf.alreadyVolunteer === true || typed || declared.nivol !== "" || declared.crfEmail !== "";
  const declare = (patch: Partial<Crf>) => {
    setTyped(true);
    onCrf(patch);
  };
  const said = (value: string) => (value.trim() === "" ? undefined : true);

  const text = (name: "profession" | "sector" | "company", label: string, auto?: string) => (
    <Field label={label} htmlFor={fieldId("profile", name)}>
      <Input
        value={p[name] ?? ""}
        maxLength={60}
        autoComplete={auto ?? "off"}
        onChange={(e) => {
          onProfile({ [name]: e.target.value });
        }}
      />
    </Field>
  );
  return (
    <div className="flex flex-col gap-7">
      <MultiChoice
        legend="Ce que tu aimerais faire"
        hint={`${String(LIMITS.activities)} choix au plus.`}
        options={[...ACTIVITY_OPTIONS, ...kept]}
        values={activities}
        max={LIMITS.activities}
        onChange={(values) => {
          onCrf({ activities: values });
        }}
      />

      <div className="flex flex-col gap-4">
        <YesNo
          legend="Déjà bénévole à la Croix-Rouge ?"
          name="alreadyVolunteer"
          id={fieldId("crf", "alreadyVolunteer")}
          value={crf.alreadyVolunteer}
          required={false}
          onChange={(v) => {
            setTyped(false);
            onCrf({ alreadyVolunteer: v });
          }}
        />
        {showCrf && (
          <>
            <Field
              label="Ton NIVOL"
              htmlFor={fieldId("crf", "nivol")}
              hint="11 chiffres et une lettre, si tu le connais."
              error={errorOf("nivol")}
              quietError
            >
              <Input
                value={crf.hasNivol === false ? "" : (crf.nivol ?? "")}
                maxLength={20}
                autoCapitalize="characters"
                autoComplete="off"
                onChange={(e) => {
                  declare({ nivol: e.target.value, hasNivol: said(e.target.value) });
                }}
              />
            </Field>
            <Field
              label="Ton e-mail Croix-Rouge"
              htmlFor={fieldId("crf", "crfEmail")}
              hint="Il se termine par @croix-rouge.fr."
              error={errorOf("crfEmail")}
              quietError
            >
              <Input
                type="email"
                value={crf.hasCrfEmail === false ? "" : (crf.crfEmail ?? "")}
                maxLength={120}
                autoComplete="off"
                onChange={(e) => {
                  declare({ crfEmail: e.target.value, hasCrfEmail: said(e.target.value) });
                }}
              />
            </Field>
          </>
        )}
      </div>

      <Rows
        title="Diplômes"
        hint="Pas de copie à envoyer."
        rows={diplomas.length}
        max={LIMITS.diplomas}
        add="Ajouter un diplôme"
        removeLabel={(i) => `Retirer le diplôme ${String(i + 1)}`}
        onAdd={() => {
          onProfile({ diplomas: [...diplomas, { label: "" }] });
        }}
        onRemove={(i) => {
          onProfile({ diplomas: without(diplomas, i) });
        }}
      >
        {(i) => (
          <Field label={`Diplôme ${String(i + 1)}`} htmlFor={`dossier-diploma-${String(i)}`}>
            <DiplomaPicker
              id={`dossier-diploma-${String(i)}`}
              catalog={catalog}
              value={diplomas[i]?.label ?? ""}
              onChange={(next) => {
                onProfile({
                  diplomas: diplomas.map((d, j) =>
                    j === i ? { ...d, label: next.label, code: next.code } : d,
                  ),
                });
              }}
            />
          </Field>
        )}
      </Rows>

      <MultiChoice
        legend="Permis de conduire"
        hint={`${String(LIMITS.licenses)} choix au plus. Pas de copie à envoyer.`}
        options={LICENSE_OPTIONS}
        values={p.licenses ?? []}
        max={LIMITS.licenses}
        onChange={(licenses) => {
          onProfile({ licenses });
        }}
      />

      <div className="flex flex-col gap-4">
        {text("profession", "Profession ou études", "organization-title")}
        {text("sector", "Secteur professionnel")}
        {text("company", "Entreprise", "organization")}
      </div>

      <Rows
        title="Langues parlées"
        rows={languages.length}
        max={LIMITS.languages}
        add="Ajouter une langue"
        removeLabel={(i) => `Retirer la langue ${String(i + 1)}`}
        onAdd={() => {
          onProfile({ languages: [...languages, { label: "" }] });
        }}
        onRemove={(i) => {
          onProfile({ languages: without(languages, i) });
        }}
      >
        {(i) => (
          <Field label={`Langue ${String(i + 1)}`} htmlFor={`dossier-language-${String(i)}`}>
            <Input
              value={languages[i]?.label ?? ""}
              maxLength={60}
              onChange={(e) => {
                onProfile({
                  languages: languages.map((l, j) =>
                    j === i ? { ...l, label: e.target.value } : l,
                  ),
                });
              }}
            />
          </Field>
        )}
      </Rows>

      <Rows
        title="Autres compétences"
        hint="Informatique, cuisine, bricolage…"
        rows={skills.length}
        max={LIMITS.skills}
        add="Ajouter une compétence"
        removeLabel={(i) => `Retirer la compétence ${String(i + 1)}`}
        onAdd={() => {
          onProfile({ skills: [...skills, { label: "" }] });
        }}
        onRemove={(i) => {
          onProfile({ skills: without(skills, i) });
        }}
      >
        {(i) => (
          <Field label={`Compétence ${String(i + 1)}`} htmlFor={`dossier-skill-${String(i)}`}>
            <Input
              value={skills[i]?.label ?? ""}
              maxLength={60}
              onChange={(e) => {
                onProfile({
                  skills: skills.map((s, j) => (j === i ? { ...s, label: e.target.value } : s)),
                });
              }}
            />
          </Field>
        )}
      </Rows>
    </div>
  );
}

/** The files not stored yet, by kind. */
export type Uploads = Partial<Record<DossierAttachmentKind, UploadState>>;

/** The step showing an attachment: an authorisation kept by an adult moves to « Ton profil ». */
export const attachmentStep = (kind: string, steps: readonly DossierStep[]): DossierStep =>
  kind === "PARENTAL_AUTH" && steps.includes("representant") ? "representant" : "profil";

function SummaryList({ rows }: { rows: [string, string][] }) {
  if (rows.length === 0) return <p className="text-small text-muted">Rien de renseigné.</p>;
  return (
    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-small text-muted">{label}</dt>
          <dd className="text-small font-semibold wrap-anywhere text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const labels = (rows: readonly { label: string }[] | undefined) =>
  (rows ?? [])
    .map((r) => r.label.trim())
    .filter((label) => label !== "")
    .join(", ");

/** Rows of the summary of a step, for the review: what will be sent, nothing else. */
export function summaryRows(
  step: DossierStep,
  draft: DossierDraft,
  /** Those shown in this step. */
  attachments: readonly AttachmentView[],
): [string, string][] {
  const rows: [string, string][] = (STEP_FIELDS[step] ?? []).map((def) => [
    def.label,
    displayValue(def, fieldValue(draft, def)),
  ]);
  if (step === "profil") {
    const crf = draft.crf ?? {};
    const p = draft.profile ?? {};
    const declared = declaredCrf(draft);
    const no = (said: boolean | undefined) => (said === false ? "Non" : "");
    rows.push(
      ["Ce que tu aimerais faire", (crf.activities ?? []).join(", ")],
      ["Déjà bénévole", crf.alreadyVolunteer ? "Oui" : no(crf.alreadyVolunteer)],
      ["NIVOL", declared.nivol || no(crf.hasNivol)],
      ["E-mail Croix-Rouge", declared.crfEmail || no(crf.hasCrfEmail)],
      ["Diplômes", labels(p.diplomas)],
      ["Permis", (p.licenses ?? []).join(", ")],
      ["Profession ou études", p.profession ?? ""],
      ["Secteur professionnel", p.sector ?? ""],
      ["Entreprise", p.company ?? ""],
      ["Langues", labels(p.languages)],
      ["Compétences", labels(p.skills)],
    );
  }
  for (const kind of new Set(attachments.map((a) => a.kind))) {
    const names = attachments.filter((a) => a.kind === kind).map((a) => a.fileName);
    rows.push([DOCUMENT_KIND_LABELS[kind as DossierAttachmentKind], names.join(", ")]);
  }
  return rows.filter(([, value]) => value.trim() !== "");
}

/** Last screen: what is missing, the summary of each step, the information on the data. */
export function ReviewStep({
  steps,
  draft,
  attachments,
  uploads,
  issues,
  rgpdNotice,
  onGoTo,
  onConsent,
  consentError,
}: {
  /** The numbered steps. */
  steps: readonly DossierStep[];
  draft: DossierDraft;
  attachments: AttachmentView[];
  uploads: Uploads;
  issues: DossierIssue[];
  rgpdNotice: string;
  /** Opens a step with its errors shown. */
  onGoTo: (step: DossierStep) => void;
  onConsent: (value: boolean) => void;
  consentError?: string;
}) {
  const blocking = issues.filter((i) => i.step !== "relecture");
  const pending = Object.entries(uploads).map(([kind, upload]) => ({
    kind,
    upload,
    step: attachmentStep(kind, steps),
  }));
  return (
    <div className="flex flex-col gap-5">
      {blocking.length > 0 && (
        <div
          className="flex flex-col gap-2 rounded-inner bg-warn-soft p-4"
          role="region"
          aria-labelledby="dossier-todo-title"
        >
          <h3 id="dossier-todo-title" className="text-body font-semibold text-warn-ink">
            À compléter avant l&apos;envoi ({blocking.length})
          </h3>
          <ul className="flex flex-col gap-3">
            {steps
              .map((step) => ({ step, list: blocking.filter((i) => i.step === step) }))
              .filter(({ list }) => list.length > 0)
              .map(({ step, list }) => (
                <li key={step} className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-label={`Compléter l'étape ${DOSSIER_STEP_LABELS[step]}`}
                    className="min-h-11 cursor-pointer self-start rounded-control text-body font-semibold text-ink underline underline-offset-2 focus-ring"
                    onClick={() => {
                      onGoTo(step);
                    }}
                  >
                    {DOSSIER_STEP_LABELS[step]}
                  </button>
                  {list.map((issue) => (
                    <p key={issue.field} className="text-small text-ink">
                      {issue.message}
                    </p>
                  ))}
                </li>
              ))}
          </ul>
        </div>
      )}
      {pending.map(({ kind, upload, step }) => (
        <div
          key={kind}
          className={cn(
            "flex flex-col gap-1 rounded-inner p-4",
            upload.status === "failed" ? "bg-danger-soft" : "bg-veil",
          )}
        >
          <p className="text-small font-semibold wrap-anywhere text-ink">{uploadText(upload)}</p>
          {upload.status === "failed" && (
            <button
              type="button"
              aria-label={`Revoir le fichier : ${DOSSIER_STEP_LABELS[step]}`}
              className="min-h-11 cursor-pointer self-start rounded-control text-small font-semibold text-ink underline underline-offset-2 focus-ring"
              onClick={() => {
                onGoTo(step);
              }}
            >
              Revoir le fichier
            </button>
          )}
        </div>
      ))}
      {steps.map((step) => (
        <section
          key={step}
          className="flex flex-col gap-2 border-b border-line pb-4 last:border-b-0"
          aria-labelledby={`dossier-summary-${step}`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 id={`dossier-summary-${step}`} className="text-body font-semibold text-ink">
              {DOSSIER_STEP_LABELS[step]}
            </h3>
            <Button
              type="button"
              variant="ghost"
              className="-mr-5"
              leftIcon={<Pencil className="size-4" />}
              aria-label={`Modifier : ${DOSSIER_STEP_LABELS[step]}`}
              onClick={() => {
                onGoTo(step);
              }}
            >
              Modifier
            </Button>
          </div>
          <SummaryList
            rows={summaryRows(
              step,
              draft,
              attachments.filter((a) => attachmentStep(a.kind, steps) === step),
            )}
          />
        </section>
      ))}
      <section className="flex flex-col gap-3" aria-labelledby="dossier-rgpd-title">
        <h3 id="dossier-rgpd-title" className="text-body font-semibold text-ink">
          Tes données personnelles
        </h3>
        <details className="rounded-inner bg-veil px-4 py-1.5">
          <summary className="min-h-11 cursor-pointer rounded-control py-2 font-medium text-ink focus-ring">
            Lire l&apos;information sur tes données
          </summary>
          <div className="mt-1 mb-2.5 text-small whitespace-pre-line text-ink-2">{rgpdNotice}</div>
        </details>
        <Checkbox
          id={fieldId("consent", "rgpd")}
          label="J'ai lu l'information sur l'utilisation de mes données personnelles."
          checked={draft.consent?.rgpd === true}
          aria-invalid={consentError ? true : undefined}
          aria-describedby={consentError ? "dossier-consent-error" : undefined}
          onChange={(e) => {
            onConsent(e.target.checked);
          }}
        />
        {consentError && (
          <p id="dossier-consent-error" className={fieldErrorClasses}>
            {consentError}
          </p>
        )}
      </section>
    </div>
  );
}
