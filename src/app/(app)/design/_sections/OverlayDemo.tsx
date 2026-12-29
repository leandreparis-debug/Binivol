"use client";

import { useState } from "react";
import { Archive, Pencil } from "lucide-react";
import { ChoiceGroup } from "@/components/dossier/fields";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { Toast } from "@/components/ui/Toast";

/** Dialog, menu and toast, opened by a button. */
export function OverlayDemo() {
  const [toast, setToast] = useState(false);
  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline">Ouvrir une fenêtre</Button>
        </DialogTrigger>
        <DialogContent title="Nouvelle tâche" description="Exemple fictif, rien n'est enregistré.">
          <div className="flex flex-col gap-4">
            <Field label="Titre" required>
              <Input autoComplete="off" />
            </Field>
            <Field label="Note">
              <Textarea />
            </Field>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="soft">Annuler</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button>Ajouter</Button>
              </DialogClose>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">Ouvrir un menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem>
            <Pencil aria-hidden="true" /> Modifier
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <Archive aria-hidden="true" /> Archiver
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="outline"
        onClick={() => {
          setToast(true);
        }}
      >
        Afficher un message
      </Button>
      {toast && (
        <Toast
          message="Tâche terminée"
          actionLabel="Annuler"
          onAction={() => undefined}
          onClose={() => {
            setToast(false);
          }}
        />
      )}
    </>
  );
}

/** Pill radios of the online file. */
export function ChoiceDemo() {
  const [value, setValue] = useState("yes");
  return (
    <ChoiceGroup
      legend="As-tu déjà un NIVOL ?"
      name="design-choice"
      value={value}
      options={[
        { value: "yes", label: "Oui" },
        { value: "no", label: "Non" },
      ]}
      onChange={setValue}
    />
  );
}
