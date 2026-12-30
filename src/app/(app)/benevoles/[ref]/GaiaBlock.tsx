"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Eye, FileCheck2, Undo2 } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { CopyAllButton, CopyField } from "@/components/ui/CopyField";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { formatDateTime, formatLongDate } from "@/lib/dates";
import { erasedOn, undoNotice, waitNotice, type ErasedDates } from "@/lib/erasureTexts";
import { gaiaCopyText, type GaiaRow } from "@/lib/gaia";
import type { GaiaBlockView } from "@/server/services/gaia";
import {
  completeAttestationAction,
  readGaiaSheetAction,
  setGaiaChecklistAction,
  undoFinalizeAction,
} from "./gaiaActions";
import { ReenterDialog } from "./ReenterDialog";

const BIRTH_ROWS = ["birthDate", "birthPlace", "birthCountry"];
const ADDRESS_ROWS = ["street", "addressComplement", "postalCode", "city", "country"];

/** What an empty row says: erased is not the same as never given. */
function emptyRow(key: string, erased: ErasedDates): string {
  if (key === "nationality") return "À demander (non recueillie)";
  const date = BIRTH_ROWS.includes(key)
    ? erased.birth
    : ADDRESS_ROWS.includes(key)
      ? erased.address
      : key.startsWith("emergency")
        ? erased.contacts
        : null;
  return date ? `Donnée effacée le ${formatLongDate(date)}` : "Non renseigné";
}

/** The prefilled sheet: read on demand (journaled), one « Copier » per field. */
function GaiaSheet({ personId, erased }: { personId: string; erased: ErasedDates }) {
  const [rows, setRows] = useState<GaiaRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!rows) {
    return (
      <div className="flex flex-col gap-2">
        <Button
          variant="outline"
          className="self-start"
          leftIcon={<Eye aria-hidden="true" />}
          loading={pending}
          onClick={() => {
            setError(null);
            start(async () => {
              const result = await readGaiaSheetAction({ personId });
              if (result.ok) setRows(result.data);
              else setError(result.error);
            });
          }}
        >
          Afficher la fiche Gaia
        </Button>
        <p className="text-small text-muted">
          Les valeurs à saisir dans Gaia, dans l&apos;ordre de son écran de création. Cette
          consultation est enregistrée.
        </p>
        {error && (
          <p role="alert" className="text-small font-medium text-danger-ink">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <CopyAllButton
        variant="primary"
        doneMessage="Toute la fiche est copiée."
        getText={() => gaiaCopyText(rows)}
      >
        Tout copier
      </CopyAllButton>
      <ul className="flex flex-col divide-y divide-line" data-testid="gaia-sheet">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="flex min-w-0 flex-col">
              <span className="text-small text-muted">{row.label}</span>
              <span className="text-body break-words text-ink">
                {row.value || <span className="text-muted">{emptyRow(row.key, erased)}</span>}
              </span>
            </div>
            {row.value && <CopyField label={row.label} text={row.value} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Checklist({ personId, block }: { personId: string; block: GaiaBlockView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <fieldset className="flex flex-col gap-3" data-testid="gaia-checklist">
      <legend className="mb-1 text-small font-medium text-muted">Liste à cocher</legend>
      {block.checklist.map((item) => (
        <Checkbox
          key={item.key}
          checked={item.checked !== null}
          disabled={pending || block.stage !== "GAIA"}
          label={item.label}
          hint={
            item.checked
              ? `Coché par ${item.checked.by} le ${formatDateTime(new Date(item.checked.at))}`
              : undefined
          }
          onChange={(event) => {
            const checked = event.target.checked;
            setError(null);
            start(async () => {
              const result = await setGaiaChecklistAction({
                personId,
                candidacyId: block.candidacyId,
                key: item.key,
                checked,
              });
              if (!result.ok) setError(result.error);
              router.refresh();
            });
          }}
        />
      ))}
      {error && (
        <p role="alert" className="text-small font-medium text-danger-ink">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function UndoDialog({
  personId,
  candidacyId,
  erased,
}: {
  personId: string;
  candidacyId: string;
  erased: ErasedDates;
}) {
  const notice = undoNotice(erased);
  const [open, setOpen] = useState(false);
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="self-start" leftIcon={<Undo2 aria-hidden="true" />}>
          Annuler la clôture
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Annuler la clôture"
        description="Pour une clôture faite par erreur, dans les 7 jours. Le NIVOL et l'e-mail Croix-Rouge sont retirés de la fiche, la personne redevient candidate et la candidature revient à « Création Gaia ». Tout est tracé."
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get("reason");
            const reason = typeof value === "string" ? value : "";
            run(() => undoFinalizeAction({ personId, candidacyId, reason }), {
              onSuccess: () => {
                setOpen(false);
              },
            });
          }}
        >
          {notice && (
            <p className="rounded-inner bg-warn-soft p-3 text-body text-warn-ink">{notice}</p>
          )}
          <Field label="Motif" htmlFor="undo-reason" error={errorOf("reason")} required>
            <Textarea id="undo-reason" name="reason" rows={3} maxLength={500} />
          </Field>
          <FormMessage feedback={feedback} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Fermer
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              Annuler la clôture
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** After an undone integration, `canReenter`: type the address and birth again. */
function Reentry({
  personId,
  erased,
  birthRequired,
}: {
  personId: string;
  erased: ErasedDates;
  birthRequired: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const gone = erasedOn(erased);
  const them = erased.address && erased.birth ? "les" : "la";
  return (
    <div className="flex flex-col gap-2">
      {saved ? (
        <p role="status" className="text-body font-medium text-ok-ink">
          Adresse et naissance enregistrées.
        </p>
      ) : (
        <p className="text-body text-ink-2">
          {gone
            ? `${gone} Ressaisis-${them} avant de finaliser l'intégration.`
            : "Une erreur dans l'adresse ou la naissance ? Ressaisis-les avant de finaliser l'intégration."}
          {birthRequired && " Sans sa naissance, le NIVOL ne peut pas être ajouté."}
        </p>
      )}
      <ReenterDialog
        personId={personId}
        onSaved={() => {
          setSaved(true);
        }}
      />
    </div>
  );
}

/**
 * « Gaia » block of the Intégration tab (step 9): the sheet to copy into Gaia,
 * the dated checklist; after the closure, the certificate completed with the
 * NIVOL and, within 7 days, the undo. What an erasure waits for, and the way
 * out (ADR-084).
 */
export function GaiaBlock({
  personId,
  block,
  erased,
  birthRequired,
  canCompleteAttestation,
}: {
  personId: string;
  block: GaiaBlockView;
  /** When the address and birth were erased, if they were. */
  erased: ErasedDates;
  /** The server refuses the NIVOL until the birth is typed again. */
  birthRequired: boolean;
  canCompleteAttestation: boolean;
}) {
  const { pending, feedback, run } = useFormAction<unknown>();
  const { attestation, canUndo, erasure } = block;
  const wait = erasure && waitNotice(erasure, { attestation, canUndo });
  // Says why and what to do: once is enough.
  const saidByWait = erasure?.reason === "ATTESTATION_BIRTH";
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Gaia</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {block.stage === "GAIA" ? (
          <>
            <p className="text-body text-ink-2">
              Crée la personne dans Gaia, l&apos;outil national, avec la fiche ci-dessous. Binivole
              ne s&apos;y connecte jamais. Ensuite, « Finaliser l&apos;intégration » enregistre le
              NIVOL et l&apos;e-mail Croix-Rouge que Gaia a attribués.
            </p>
            {block.canReenter && (
              <Reentry personId={personId} erased={erased} birthRequired={birthRequired} />
            )}
            <GaiaSheet personId={personId} erased={erased} />
            <Checklist personId={personId} block={block} />
          </>
        ) : (
          <>
            {block.closedAt && (
              <p className="text-body text-ink-2">
                Intégration finalisée le {formatDateTime(block.closedAt)}.
              </p>
            )}
            {wait && (
              <div className="flex flex-col gap-1 rounded-inner bg-warn-soft p-3 text-warn-ink">
                <p className="text-body font-semibold">{wait.text}</p>
                {wait.wayOut && <p className="text-body">{wait.wayOut}</p>}
              </div>
            )}
            {attestation === "kept" && (
              <p className="text-small text-ink-2">
                L&apos;attestation garde l&apos;ancien numéro : la naissance est effacée, on ne peut
                plus la refaire.
              </p>
            )}
            {attestation === "noBirth" && !saidByWait && (
              <p className="text-small text-ink-2">
                Le dossier signé n&apos;a pas de date de naissance : l&apos;attestation avec le
                NIVOL ne peut pas être faite. Dépose dans Documents un certificat d&apos;aptitude
                avec son NIVOL et sa date de naissance.
              </p>
            )}
            {block.attestation === "pending" && (
              <div className="flex flex-col gap-2">
                {erasure?.reason !== "ATTESTATION_FILE" && (
                  <p className="text-small text-ink-2">
                    L&apos;attestation d&apos;aptitude attend encore le NIVOL.
                  </p>
                )}
                {canCompleteAttestation && (
                  <Button
                    className="self-start"
                    leftIcon={<FileCheck2 aria-hidden="true" />}
                    loading={pending}
                    onClick={() => {
                      run(() => completeAttestationAction({ personId }), {
                        success: "Attestation complétée avec le NIVOL.",
                      });
                    }}
                  >
                    Compléter l&apos;attestation
                  </Button>
                )}
              </div>
            )}
            {block.attestation === "done" && (
              <p className="text-small text-ink-2">
                {block.attestationByHand
                  ? "Une attestation d'aptitude a été déposée à la main (onglet Dossier, Documents). Binivole n'a pas vérifié son NIVOL."
                  : "L'attestation d'aptitude est complétée avec le NIVOL (onglet Dossier, Documents)."}
              </p>
            )}
            <FormMessage feedback={feedback} />
            {block.canUndo && block.candidacyId && (
              <UndoDialog personId={personId} candidacyId={block.candidacyId} erased={erased} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
