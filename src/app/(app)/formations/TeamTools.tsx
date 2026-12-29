"use client";

import { useState } from "react";
import { ClipboardCopy, Pencil, Plus } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";
import { REFERENCE_CATEGORY_LABELS } from "@/lib/labels";
import type { ReferenceOption } from "@/server/services/trainings";
import { createReferenceAction, updateReferenceAction } from "./actions";
import { guarded } from "./formTools";

/** « Copier les e-mails » of a Trouver result, separated by `;`. */
export function CopyEmails({ emails }: { emails: string[] }) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        leftIcon={<ClipboardCopy aria-hidden="true" />}
        disabled={emails.length === 0}
        onClick={() => {
          void navigator.clipboard
            .writeText(emails.join(";"))
            .then(() => {
              setDone(
                `${String(emails.length)} e-mail${emails.length > 1 ? "s" : ""} copié${emails.length > 1 ? "s" : ""}.`,
              );
            })
            .catch(() => {
              setDone("Copie impossible : sélectionne les adresses.");
            });
        }}
      >
        Copier les e-mails
      </Button>
      <p role="status" className="text-small text-ink-2">
        {done}
      </p>
    </div>
  );
}

const PROFILES = ["ACTION", "LASER", "FORMAT", "FORMAT_GP", "DIAMANT"] as const;

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/** The fields an addition and an edit share, as the actions read them. */
const sharedInput = (f: FormData) => ({
  label: text(f, "label"),
  category: text(f, "category"),
  validityMonths: text(f, "validityMonths"),
  expiresEndOfYear: f.get("expiresEndOfYear") === "on",
  forbiddenForMinors: f.get("forbiddenForMinors") === "on",
  prerequisiteIds: f.getAll("prerequisites").map(String),
});

/** Name, category, validity and minors. `idPrefix` keeps the ids apart. */
function ReferenceFields({
  idPrefix,
  item,
  training,
  errorOf,
}: {
  idPrefix: string;
  item?: ReferenceOption;
  training: boolean;
  errorOf: (field: string) => string | undefined;
}) {
  return (
    <>
      <Field label="Libellé" htmlFor={`${idPrefix}-label`} error={errorOf("label")} required>
        <Input id={`${idPrefix}-label`} name="label" defaultValue={item?.label} maxLength={120} />
      </Field>
      <Field
        label="Catégorie"
        htmlFor={`${idPrefix}-cat`}
        error={errorOf("category")}
        required={!item}
      >
        <Select id={`${idPrefix}-cat`} name="category" defaultValue={item?.category ?? ""}>
          {!item && (
            <option value="" disabled>
              Choisis une catégorie
            </option>
          )}
          {Object.entries(REFERENCE_CATEGORY_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      {training && (
        <>
          <Field
            label="Validité (mois)"
            htmlFor={`${idPrefix}-val`}
            hint="Vide : pas d'expiration en mois"
            error={errorOf("validityMonths")}
          >
            <Input
              id={`${idPrefix}-val`}
              name="validityMonths"
              inputMode="numeric"
              defaultValue={item?.validityMonths ?? ""}
            />
          </Field>
          <Checkbox
            name="expiresEndOfYear"
            defaultChecked={item?.expiresEndOfYear}
            label="Expire au 31/12"
          />
          {item && (
            <p className="text-small text-ink-2">
              Changer la validité recalcule les formations obtenues, et qui est dans À inscrire.
            </p>
          )}
        </>
      )}
      <Checkbox
        name="forbiddenForMinors"
        defaultChecked={item?.forbiddenForMinors}
        label="Interdit aux mineurs"
      />
    </>
  );
}

function Prerequisites({
  trainings,
  chosen = [],
}: {
  trainings: ReferenceOption[];
  chosen?: ReferenceOption["prerequisites"];
}) {
  if (trainings.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-small font-medium text-ink">Prérequis</legend>
      {trainings.map((t) => (
        <Checkbox
          key={t.id}
          name="prerequisites"
          value={t.id}
          defaultChecked={chosen.some((p) => p.id === t.id)}
          label={`${t.code} — ${t.label}`}
        />
      ))}
    </fieldset>
  );
}

/** « Ajouter une formation » to the reference list. */
export function AddTrainingDialog({ all }: { all: ReferenceOption[] }) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, run, reset } = useFormAction<{ id: string }>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button className="self-start" leftIcon={<Plus aria-hidden="true" />}>
          Ajouter une formation
        </Button>
      </DialogTrigger>
      <DialogContent title="Ajouter une formation">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                guarded(() => createReferenceAction({ code: text(f, "code"), ...sharedInput(f) })),
              {
                onSuccess: () => {
                  setOpen(false);
                },
              },
            );
          }}
        >
          <Field
            label="Code"
            htmlFor="rf-new-code"
            hint="2 à 20 lettres, chiffres ou « _ ». Il ne change plus ensuite."
            error={errorOf("code")}
            required
          >
            <Input id="rf-new-code" name="code" maxLength={20} autoCapitalize="characters" />
          </Field>
          <ReferenceFields idPrefix="rf-new" training errorOf={errorOf} />
          <Prerequisites trainings={all.filter((r) => r.kind === "TRAINING")} />
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              Ajouter
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What the dialog showed: the save is refused when it is no longer true. */
const seenOf = (item: ReferenceOption) => ({
  label: item.label,
  category: item.category,
  validityMonths: item.validityMonths,
  expiresEndOfYear: item.expiresEndOfYear,
  forbiddenForMinors: item.forbiddenForMinors,
  managedBy: item.managedBy,
  active: item.active,
  prerequisiteIds: item.prerequisites.map((p) => p.id),
});

/** Edits one item of the reference list (TOPAZE, FORMAT). Never deleted: « Active ». */
export function ReferenceEditor({ item, all }: { item: ReferenceOption; all: ReferenceOption[] }) {
  // The item as it was when the dialog opened, whatever a refresh brings since.
  const [opened, setOpened] = useState<ReferenceOption | null>(null);
  const shown = opened ?? item;
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  const trainings = all.filter((r) => r.kind === "TRAINING" && r.id !== item.id);
  return (
    <Dialog
      open={opened !== null}
      onOpenChange={(next) => {
        setOpened(next ? item : null);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          aria-label={`Modifier ${item.code}`}
          leftIcon={<Pencil aria-hidden="true" />}
        >
          Modifier
        </Button>
      </DialogTrigger>
      <DialogContent title={`Modifier ${item.code}`}>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            run(
              () =>
                updateReferenceAction({
                  id: item.id,
                  ...sharedInput(f),
                  seen: seenOf(shown),
                  managedBy: item.kind === "FUNCTION" ? f.getAll("managedBy").map(String) : [],
                  active: f.get("active") === "on",
                }),
              {
                onSuccess: () => {
                  setOpened(null);
                },
              },
            );
          }}
        >
          <ReferenceFields
            idPrefix={`rf-${item.id}`}
            item={shown}
            training={item.kind === "TRAINING"}
            errorOf={errorOf}
          />
          <Checkbox
            name="active"
            defaultChecked={shown.active}
            label="Active (proposée dans les listes)"
          />
          {item.kind === "TRAINING" && (
            <Prerequisites trainings={trainings} chosen={shown.prerequisites} />
          )}
          {item.kind === "FUNCTION" && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-small font-medium text-ink">Nommée par</legend>
              <p className="text-small text-muted">
                C&apos;est un repère. Chaque responsable peut nommer.
              </p>
              {PROFILES.map((p) => (
                <Checkbox
                  key={p}
                  name="managedBy"
                  value={p}
                  defaultChecked={shown.managedBy.includes(p)}
                  label={p.replace("_", " ")}
                />
              ))}
            </fieldset>
          )}
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              Enregistrer
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
