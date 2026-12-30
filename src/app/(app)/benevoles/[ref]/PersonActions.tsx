"use client";

import { useState } from "react";
import type { LeftReason, PersonStatus } from "@/generated/prisma/enums";
import { type FormFeedback, FormMessage, useFormAction } from "@/components/person/useFormAction";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { formatDayInWords, toParisDay } from "@/lib/dates";
import { CIVILITY_LABELS, LEFT_REASON_LABELS, PERSON_STATUS_LABELS } from "@/lib/labels";
import { NIVOL_EXAMPLE } from "@/lib/nivol";
import { LEFT_REASONS, STATUS_CHOICES } from "@/lib/personForms";
import { formatPhone } from "@/lib/phone";
import { addDaysIso, isoDay } from "@/lib/todos";
import { Message, refusal, useFieldsAction, useReload } from "../../formations/formTools";
import {
  changeStatusAction,
  correctNivolAction,
  returnFormerAction,
  updateIdentityAction,
} from "./actions";
import type { DialogControl } from "./dialogControl";

/** Identity fields the edit form starts from (no sensitive field). */
export interface IdentityValues {
  civility: "MME" | "M" | null;
  firstName: string;
  lastName: string;
  birthName: string | null;
  usageName: string | null;
  email: string | null;
  phone: string | null;
  proEmail: string | null;
  proPhone: string | null;
  profession: string | null;
  sector: string | null;
  company: string | null;
  notes: string | null;
  greetingOptOut: boolean;
}

/** The person as the forms of the menu need her. */
export interface PersonForActions {
  id: string;
  /** Readable reference (P-00001). */
  ref: string;
  name: string;
  status: PersonStatus;
  nivol: string | null;
  legacyImport: boolean;
  /** Planned end of the pause, `AAAA-MM-JJ`. */
  pauseUntil: string | null;
  identity: IdentityValues;
}

interface FormProps {
  person: PersonForActions;
  control: DialogControl;
}

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

function FormButtons({ pending, label }: { pending: boolean; label: string }) {
  return (
    <div className="mt-6 flex flex-wrap justify-end gap-2">
      <DialogClose asChild>
        <Button variant="ghost" type="button">
          Annuler
        </Button>
      </DialogClose>
      <Button type="submit" loading={pending}>
        {label}
      </Button>
    </div>
  );
}

export interface StatusDialogProps {
  person: Pick<PersonForActions, "id" | "status" | "nivol" | "legacyImport" | "pauseUntil">;
  control: DialogControl;
  /** Whose status, when the page around does not say it; also in `onSaved`. */
  name?: string;
  /** What was saved, to say on the page: the line may be gone. */
  onSaved?: (message: string) => void;
  /** The page is up to date after « Recharger »: the line may be gone. */
  onReloaded?: () => void;
}

/** « Changer le statut »: pause and its new end, departure, return. */
export function StatusDialog({ person, control, name, onSaved, onReloaded }: StatusDialogProps) {
  const { id: personId, status, nivol, legacyImport } = person;
  const [choice, setChoice] = useState<PersonStatus>(status === "CANDIDATE" ? "ACTIVE" : status);
  const { pending, feedback, errorOf, corrected, run, reset } = useFieldsAction<null>();
  const [note, setNote] = useState<FormFeedback | null>(null);
  const message = feedback ?? note;
  const formRef = useRefusalFocus(message, !pending);
  const { reload, reloading } = useReload(() => {
    reset();
    setNote({ tone: "ok", text: "La page est à jour. Vérifie avant d'enregistrer." });
    onReloaded?.();
  });
  /** Already paused: only the end of the pause moves. */
  const extending = status === "PAUSED" && choice === "PAUSED";
  const today = toParisDay();
  const tomorrow = addDaysIso(isoDay(today), 1);
  const wrongReturn = (day: string) => {
    if (!extending) return null;
    if (!day) return "Choisis la nouvelle date de reprise.";
    return day < tomorrow ? "Choisis une date à partir de demain." : null;
  };
  const savedText = (until: string) => {
    const end = new Date(`${until}T00:00:00.000Z`);
    const what = extending
      ? `Pause prolongée jusqu'au ${formatDayInWords(end, today, { weekday: true })}`
      : `Statut enregistré : ${PERSON_STATUS_LABELS[choice]}`;
    return `${what}${name ? `, ${name}` : ""}.`;
  };
  const nivolMissing = choice === "ACTIVE" && !nivol && !legacyImport;
  return (
    <Dialog
      open={control.open}
      onOpenChange={(next) => {
        control.onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent
        onCloseAutoFocus={control.onCloseAutoFocus}
        title="Changer le statut"
        description={`${name ? `${name}. ` : ""}Le changement est enregistré dans l'historique de la fiche.`}
      >
        <form
          ref={formRef}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            setNote(null);
            const form = new FormData(event.currentTarget);
            const until = text(form, "pauseUntil");
            run(
              async () =>
                refusal({ pauseUntil: wrongReturn(until) }) ??
                changeStatusAction({
                  personId,
                  status: choice,
                  leftAt: text(form, "leftAt"),
                  leftReason: text(form, "leftReason") as LeftReason | "",
                  leftComment: text(form, "leftComment"),
                  pausedAt: text(form, "pausedAt"),
                  pauseUntil: until,
                  pauseReason: text(form, "pauseReason"),
                  endAppointments: form.get("endAppointments") === "on",
                  reason: text(form, "reason"),
                  seen: { status, pauseUntil: person.pauseUntil },
                }),
              {
                onSuccess: () => {
                  onSaved?.(savedText(until));
                  control.onOpenChange(false);
                },
              },
            );
          }}
          className="flex flex-col gap-4"
        >
          <Field label="Nouveau statut" htmlFor="status-choice" error={errorOf("status")} required>
            <Select
              id="status-choice"
              name="status"
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value as PersonStatus);
              }}
            >
              {STATUS_CHOICES.map((s) => (
                <option key={s} value={s}>
                  {s === "PAUSED" && status === "PAUSED"
                    ? "Prolonger la pause"
                    : PERSON_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </Field>
          {nivolMissing && (
            <p role="alert" className="rounded-inner bg-warn-soft p-3 text-small text-warn-ink">
              Cette personne n&apos;a pas de NIVOL : elle ne peut pas passer en Actif. Le NIVOL est
              attribué par Gaia.
            </p>
          )}
          {choice === "LEFT" && (
            <>
              <Field label="Date de départ" htmlFor="left-at" error={errorOf("leftAt")} required>
                <Input id="left-at" name="leftAt" type="date" />
              </Field>
              <Field
                label="Motif de départ"
                htmlFor="left-reason"
                error={errorOf("leftReason")}
                required
              >
                <Select id="left-reason" name="leftReason" defaultValue="">
                  <option value="">Choisir un motif</option>
                  {LEFT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {LEFT_REASON_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Commentaire" htmlFor="left-comment" error={errorOf("leftComment")}>
                <Textarea id="left-comment" name="leftComment" rows={3} />
              </Field>
              <Checkbox
                name="endAppointments"
                defaultChecked
                label="Terminer les nominations en cours à cette date"
              />
              <p className="text-small text-muted">
                La date de purge est calculée à partir de la date de départ et de la durée de
                conservation.
              </p>
            </>
          )}
          {choice === "PAUSED" && (
            <>
              {!extending && (
                <Field label="Début de la pause" htmlFor="pause-at" error={errorOf("pausedAt")}>
                  <Input id="pause-at" name="pausedAt" type="date" />
                </Field>
              )}
              <Field
                label={extending ? "Nouvelle date de reprise" : "Reprise prévue"}
                htmlFor="pause-until"
                hint="Un rappel sera créé à cette date."
                error={errorOf("pauseUntil")}
                required={extending}
              >
                <Input
                  id="pause-until"
                  name="pauseUntil"
                  type="date"
                  {...(extending && { min: tomorrow })}
                  onChange={() => {
                    corrected("pauseUntil");
                  }}
                />
              </Field>
              <Field
                label="Motif"
                htmlFor="pause-reason"
                {...(extending && { hint: "Laisse vide pour garder le motif actuel." })}
                error={errorOf("pauseReason")}
              >
                <Input id="pause-reason" name="pauseReason" maxLength={200} />
              </Field>
            </>
          )}
          {status === "LEFT" && choice === "ACTIVE" && (
            <Field
              label="Motif du retour"
              htmlFor="status-reason"
              error={errorOf("reason")}
              required
            >
              <Textarea id="status-reason" name="reason" rows={2} maxLength={500} />
            </Field>
          )}
          <Message feedback={message} reload={reload} reloading={reloading} />
          <FormButtons pending={pending} label="Enregistrer le statut" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** « Retour d'un ancien »: LEFT → ACTIVE, with a reason. */
export function ReturnDialog({ person, control }: FormProps) {
  const personId = person.id;
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  return (
    <Dialog
      open={control.open}
      onOpenChange={(next) => {
        control.onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent
        onCloseAutoFocus={control.onCloseAutoFocus}
        title="Retour d'un ancien bénévole"
        description="La personne redevient active ; sa date de purge est effacée. Le retour est tracé."
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            run(() => returnFormerAction({ personId, reason: text(form, "reason") }), {
              onSuccess: () => {
                control.onOpenChange(false);
              },
            });
          }}
        >
          <Field label="Motif du retour" htmlFor="return-reason" error={errorOf("reason")} required>
            <Textarea id="return-reason" name="reason" rows={2} maxLength={500} />
          </Field>
          <FormMessage feedback={feedback} />
          <FormButtons pending={pending} label="Enregistrer le retour" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** « Modifier la fiche »: identity, contacts and note. */
export function IdentityDialog({ person, control }: FormProps) {
  const { id: personId, identity } = person;
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  type TextKey = Exclude<keyof IdentityValues, "greetingOptOut" | "civility">;
  const field = (name: TextKey, label: string, type = "text") => (
    <Field label={label} htmlFor={`identity-${name}`} error={errorOf(name)}>
      <Input
        id={`identity-${name}`}
        name={name}
        type={type}
        defaultValue={
          name === "phone" || name === "proPhone"
            ? formatPhone(identity[name])
            : (identity[name] ?? "")
        }
        autoComplete="off"
      />
    </Field>
  );
  return (
    <Dialog
      open={control.open}
      onOpenChange={(next) => {
        control.onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent
        onCloseAutoFocus={control.onCloseAutoFocus}
        title="Modifier l'identité et les coordonnées"
        description="Le NIVOL et l'e-mail Croix-Rouge sont gérés avec Gaia."
      >
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const value = (key: Exclude<keyof IdentityValues, "greetingOptOut">) => text(form, key);
            run(
              () =>
                updateIdentityAction({
                  personId,
                  civility: value("civility") as "MME" | "M" | "",
                  firstName: value("firstName"),
                  lastName: value("lastName"),
                  birthName: value("birthName"),
                  usageName: value("usageName"),
                  email: value("email"),
                  phone: value("phone"),
                  proEmail: value("proEmail"),
                  proPhone: value("proPhone"),
                  profession: value("profession"),
                  sector: value("sector"),
                  company: value("company"),
                  notes: value("notes"),
                  greetingOptOut: form.get("greetingOptOut") === "on",
                }),
              {
                onSuccess: () => {
                  control.onOpenChange(false);
                },
              },
            );
          }}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          <Field label="Civilité" htmlFor="identity-civility" error={errorOf("civility")}>
            <Select id="identity-civility" name="civility" defaultValue={identity.civility ?? ""}>
              <option value="">Non renseignée</option>
              <option value="MME">{CIVILITY_LABELS.MME}</option>
              <option value="M">{CIVILITY_LABELS.M}</option>
            </Select>
          </Field>
          {field("firstName", "Prénom")}
          {field("lastName", "Nom")}
          {field("birthName", "Nom de naissance")}
          {field("usageName", "Nom d'usage")}
          {field("email", "E-mail", "email")}
          {field("phone", "Téléphone", "tel")}
          {field("proEmail", "E-mail professionnel", "email")}
          {field("proPhone", "Téléphone professionnel", "tel")}
          {field("profession", "Profession")}
          {field("sector", "Secteur")}
          {field("company", "Entreprise")}
          <Field
            label="Notes"
            htmlFor="identity-notes"
            error={errorOf("notes")}
            className="sm:col-span-2"
          >
            <Textarea
              id="identity-notes"
              name="notes"
              rows={4}
              defaultValue={identity.notes ?? ""}
            />
          </Field>
          <Checkbox
            name="greetingOptOut"
            defaultChecked={identity.greetingOptOut}
            label="Ne pas recevoir les messages d'anniversaire"
            className="sm:col-span-2"
          />
          <div className="sm:col-span-2">
            <FormMessage feedback={feedback} />
            <FormButtons pending={pending} label="Enregistrer" />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NivolDialog({
  person,
  name,
  control,
}: {
  person: Pick<PersonForActions, "id" | "nivol">;
  /** Whose NIVOL, when the page around does not say it. */
  name?: string;
  control: DialogControl;
}) {
  const { id: personId, nivol } = person;
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  return (
    <Dialog
      open={control.open}
      onOpenChange={(next) => {
        control.onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent
        onCloseAutoFocus={control.onCloseAutoFocus}
        title="Corriger le NIVOL"
        description={`${name ? `${name}. ` : ""}Réservé aux erreurs de saisie. Le motif est enregistré dans le journal d'audit.`}
      >
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            run(
              () =>
                correctNivolAction({
                  personId,
                  nivol: text(form, "nivol"),
                  reason: text(form, "reason"),
                }),
              {
                onSuccess: () => {
                  if (control.onSaved) control.onSaved();
                  else control.onOpenChange(false);
                },
              },
            );
          }}
          className="flex flex-col gap-4"
        >
          <Field
            label="NIVOL corrigé"
            htmlFor="nivol-value"
            hint={`11 chiffres suivis d'une lettre, ex. ${NIVOL_EXAMPLE}`}
            error={errorOf("nivol")}
            required
          >
            <Input id="nivol-value" name="nivol" defaultValue={nivol ?? ""} className="font-mono" />
          </Field>
          <Field
            label="Motif de la correction"
            htmlFor="nivol-reason"
            error={errorOf("reason")}
            required
          >
            <Textarea id="nivol-reason" name="reason" rows={3} />
          </Field>
          <FormMessage feedback={feedback} />
          <FormButtons pending={pending} label="Corriger" />
        </form>
      </DialogContent>
    </Dialog>
  );
}
