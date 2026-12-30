"use client";

import type { AddressSuggestion } from "@/lib/geo";
import { AddressCombobox, type SuggestAddress } from "./AddressCombobox";
import { useId, useRef, useState } from "react";
import { FileUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, fieldErrorClasses, Input } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import type { DossierAttachmentKind } from "@/lib/dossierForms";
import type { DossierDraft } from "@/lib/dossierSchema";
import { fieldId, fieldValue, isRequired, type FieldDef } from "./config";

/** A choice as a pill, 48 px high, around its real (hidden) input. */
const pillClasses = (chosen: boolean, disabled = false) =>
  cn(
    "inline-flex min-h-12 press cursor-pointer items-center rounded-control border px-[18px] text-body font-semibold text-ink",
    "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
    chosen ? "border-ink bg-action" : "border-transparent bg-band hover:bg-action/45",
    disabled && "cursor-not-allowed opacity-50 hover:bg-band",
  );

export interface ChoiceGroupProps {
  /** Visible question (the legend of the group). */
  legend: string;
  name: string;
  value: string | undefined;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  required?: boolean;
  error?: string;
  hint?: string;
  /** Id of the first radio (for « go to the field » links). */
  id?: string;
}

/**
 * A short single choice (civility, yes / no) as pill radios, 48 px high.
 * Real radio inputs, grouped by a `fieldset` and its `legend`.
 */
export function ChoiceGroup({
  legend,
  name,
  value,
  options,
  onChange,
  required = false,
  error,
  hint,
  id,
}: ChoiceGroupProps) {
  const generated = useId();
  const base = id ?? `choice-${generated}`;
  const errorId = error ? `${base}-error` : undefined;
  const hintId = hint ? `${base}-hint` : undefined;
  return (
    <fieldset
      role="radiogroup"
      className="flex flex-col gap-1.5"
      aria-required={required || undefined}
      aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="mb-1.5 text-small font-medium text-ink">
        {legend}
        {required && <span aria-hidden="true"> *</span>}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option, index) => (
          <label key={option.value} className={pillClasses(value === option.value)}>
            <input
              type="radio"
              className="sr-only"
              name={name}
              id={index === 0 ? base : `${base}-${String(index)}`}
              value={option.value}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
      </div>
      {hint && (
        <p id={hintId} className="text-small text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={fieldErrorClasses}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Several short choices as pills, `max` at most. Real checkboxes. */
export function MultiChoice({
  legend,
  hint,
  options,
  values,
  max,
  required = false,
  error,
  onChange,
}: {
  legend: string;
  hint: string;
  options: readonly string[];
  values: readonly string[];
  max: number;
  /** One at least: a star here, the rule itself lives in `submissionIssues`. */
  required?: boolean;
  error?: string;
  onChange: (values: string[]) => void;
}) {
  const hintId = `multi-${useId()}`;
  const errorId = error ? `${hintId}-error` : undefined;
  return (
    <fieldset aria-describedby={[errorId, hintId].filter(Boolean).join(" ")}>
      <legend className="text-body font-semibold text-ink">
        {legend}
        {required && <span aria-hidden="true"> *</span>}
      </legend>
      <p id={hintId} className="mt-0.5 mb-2 text-small text-muted">
        {hint}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const checked = values.includes(option);
          const disabled = !checked && values.length >= max;
          return (
            <label key={option} className={pillClasses(checked, disabled)}>
              <input
                type="checkbox"
                className="sr-only"
                checked={checked}
                disabled={disabled}
                onChange={(e) => {
                  onChange(
                    e.target.checked ? [...values, option] : values.filter((v) => v !== option),
                  );
                }}
              />
              {option}
            </label>
          );
        })}
      </div>
      {error && (
        <p id={errorId} className={cn("mt-2", fieldErrorClasses)}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

const yesNo = [
  { value: "yes", label: "Oui" },
  { value: "no", label: "Non" },
] as const;

/** A yes / no question bound to an optional boolean. */
export function YesNo(props: {
  legend: string;
  name: string;
  value: boolean | undefined;
  onChange: (value: boolean) => void;
  error?: string;
  hint?: string;
  id?: string;
  /** Default true. */
  required?: boolean;
}) {
  return (
    <ChoiceGroup
      legend={props.legend}
      name={props.name}
      id={props.id}
      value={props.value === undefined ? undefined : props.value ? "yes" : "no"}
      options={yesNo}
      onChange={(v) => {
        props.onChange(v === "yes");
      }}
      error={props.error}
      hint={props.hint}
      required={props.required ?? true}
    />
  );
}

const INPUT_TYPE = { text: "text", email: "email", tel: "tel", date: "date", postal: "text" };

/** Renders one declared field of a simple step. */
export function DeclaredField({
  def,
  draft,
  error,
  onChange,
  today,
  suggest,
  onPick,
}: {
  def: FieldDef;
  draft: DossierDraft;
  error?: string;
  onChange: (value: string) => void;
  today: string;
  /** Address suggestions (fields with `assist`). */
  suggest?: SuggestAddress;
  onPick?: (suggestion: AddressSuggestion) => void;
}) {
  const id = fieldId(def.section, def.name);
  const value = fieldValue(draft, def);
  const required = isRequired(def, draft);
  if (def.kind === "choice") {
    return (
      <ChoiceGroup
        legend={def.label}
        name={id}
        id={id}
        value={value || undefined}
        options={def.options}
        onChange={onChange}
        required={required}
        error={error}
        hint={def.hint}
      />
    );
  }
  if (def.assist && suggest && onPick) {
    return (
      <Field
        label={def.label}
        htmlFor={id}
        required={required}
        error={error}
        quietError
        hint={def.hint}
      >
        <AddressCombobox
          id={id}
          kind={def.assist}
          value={value}
          maxLength={def.maxLength}
          autoComplete={def.autoComplete}
          inputMode={def.kind === "postal" ? "numeric" : undefined}
          onChange={onChange}
          onPick={onPick}
          suggest={suggest}
        />
      </Field>
    );
  }
  return (
    <Field
      label={def.label}
      htmlFor={id}
      required={required}
      error={error}
      quietError
      hint={def.hint}
    >
      <Input
        type={INPUT_TYPE[def.kind]}
        value={value}
        maxLength={def.maxLength}
        autoComplete={def.autoComplete ?? "off"}
        inputMode={def.kind === "postal" ? "numeric" : undefined}
        min={def.kind === "date" ? `${String(Number(today.slice(0, 4)) - 100)}-01-01` : undefined}
        max={def.kind === "date" ? today : undefined}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </Field>
  );
}

export interface AttachmentView {
  id: string;
  kind: string;
  fileName: string;
  sizeBytes: number;
}

/** The last file chosen of a kind, until it is stored. Kept by the form, whatever the step. */
export type UploadState =
  { status: "sending"; fileName: string } | { status: "failed"; fileName: string; message: string };

export const uploadText = (upload: UploadState) =>
  upload.status === "sending"
    ? `« ${upload.fileName} » est en cours d'envoi.`
    : `« ${upload.fileName} » n'a pas été envoyé. ${upload.message}`;

/** What the candidate reads: she holds a request, not yet a membership. */
const ATTACHMENT_TITLES: Record<DossierAttachmentKind, string> = {
  PARENTAL_AUTH: "Autorisation parentale",
  ADHESION: "Demande d'adhésion",
};

const sizeText = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`
    : `${String(Math.max(1, Math.round(bytes / 1024)))} Ko`;

/** One kind of attachment: a file is sent as soon as it is chosen. */
export function AttachmentField({
  kind,
  required,
  hint,
  enabled,
  files,
  upload,
  error,
  onAdd,
  onRemove,
  removeOnly = false,
}: {
  kind: DossierAttachmentKind;
  required: boolean;
  hint: string;
  /** False when files cannot be stored: the field says so. */
  enabled: boolean;
  files: AttachmentView[];
  upload?: UploadState;
  /** What the rules of the dossier ask. */
  error?: string;
  onAdd: (kind: DossierAttachmentKind, file: File) => void;
  onRemove: (id: string) => Promise<string | null>;
  /** A file that is no longer asked: it can only be removed. */
  removeOnly?: boolean;
}) {
  const [removing, setRemoving] = useState(false);
  const [removeFailure, setRemoveFailure] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = `dossier-file-${kind}`;
  const title = ATTACHMENT_TITLES[kind];
  const sending = upload?.status === "sending";
  const failure = removeFailure ?? (upload?.status === "failed" ? uploadText(upload) : null);
  const message = failure ?? error;
  const describedBy = message ? `${id}-error` : undefined;
  return (
    <section
      className="flex flex-col gap-3 rounded-card bg-band p-4"
      aria-labelledby={`${id}-title`}
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-title`} className="text-body font-semibold text-ink">
          {title}
          {required && <span aria-hidden="true"> *</span>}
        </h3>
        <p className="text-small text-muted">{hint}</p>
      </div>
      {files.length > 0 && (
        <ul className="flex flex-col gap-2">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex items-center justify-between gap-2 rounded-inner bg-surface py-1 pr-1 pl-3"
            >
              <span className="flex min-w-0 flex-col text-small text-ink">
                <span className="truncate font-semibold">{file.fileName}</span>
                <span className="text-muted">{sizeText(file.sizeBytes)}</span>
              </span>
              <IconButton
                type="button"
                aria-label={`Retirer ${file.fileName}`}
                disabled={removing || sending}
                onClick={() => {
                  setRemoving(true);
                  setRemoveFailure(null);
                  void onRemove(file.id).then((result) => {
                    setRemoving(false);
                    setRemoveFailure(result);
                  });
                }}
              >
                <Trash2 className="size-5" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {!removeOnly && (
        <>
          <input
            ref={input}
            id={id}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="sr-only"
            tabIndex={-1}
            disabled={!enabled}
            aria-describedby={describedBy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setRemoveFailure(null);
              onAdd(kind, file);
            }}
          />
          <label htmlFor={id} className="sr-only">
            {`Fichier : ${title}`}
          </label>
          {enabled ? (
            <p className="text-small text-muted">
              PDF, JPEG ou PNG, 10 Mo au plus. N&apos;envoie ni casier judiciaire, ni permis.
            </p>
          ) : (
            <p role="status" className="rounded-inner bg-warn-soft p-3 text-small text-warn-ink">
              L&apos;envoi de fichiers n&apos;est pas disponible sur cette démonstration. Remets ce
              document à l&apos;unité locale.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            leftIcon={<FileUp className="size-4" />}
            loading={sending}
            disabled={!enabled || removing || sending}
            aria-describedby={describedBy}
            onClick={() => input.current?.click()}
          >
            {files.length > 0 ? "Ajouter un autre fichier" : "Ajouter une photo ou un PDF"}
          </Button>
        </>
      )}
      {message && (
        <p id={`${id}-error`} role={failure ? "alert" : undefined} className={fieldErrorClasses}>
          {message}
        </p>
      )}
    </section>
  );
}
