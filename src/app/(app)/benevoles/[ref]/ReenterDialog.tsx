"use client";

import { useEffect, useRef, useState } from "react";
import { PencilLine } from "lucide-react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import type { ReenterInput } from "@/lib/candidacyForms";
import { reenterAction } from "./gaiaActions";

type FieldName = Exclude<keyof ReenterInput, "personId" | "confirmed">;

/** The labels of the candidate's own form. */
const FIELDS: { name: FieldName; label: string; wide?: boolean; optional?: boolean }[] = [
  { name: "birthDate", label: "Date de naissance" },
  { name: "birthCity", label: "Ville de naissance" },
  { name: "birthDepartment", label: "Département de naissance", optional: true },
  { name: "birthCountry", label: "Pays de naissance" },
  { name: "street", label: "Numéro et voie", wide: true },
  { name: "addressComplement", label: "Complément d'adresse", wide: true, optional: true },
  { name: "postalCode", label: "Code postal" },
  { name: "city", label: "Ville" },
  { name: "country", label: "Pays de résidence" },
];

function typedIn(form: HTMLFormElement): Record<FieldName, string> {
  const data = new FormData(form);
  return Object.fromEntries(
    FIELDS.map(({ name }) => {
      const value = data.get(name);
      return [name, typeof value === "string" ? value : ""];
    }),
  ) as Record<FieldName, string>;
}

/**
 * « Ressaisir l'adresse et la naissance », after an undone integration
 * (ADR-084). Empty at each opening: nothing held is sent to the browser, and
 * nothing typed stays in it. A date that changes a minor into an adult, or the
 * reverse, is a question.
 */
export function ReenterDialog({ personId, onSaved }: { personId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const ask = useRef<HTMLDivElement>(null);
  const { pending, feedback, errorOf, run, reset } = useFormAction<null>();
  useEffect(() => {
    if (question) ask.current?.focus();
  }, [question]);

  const send = (confirmed: boolean) => {
    if (!form.current) return;
    const values = typedIn(form.current);
    run(() => reenterAction({ personId, ...values, confirmed }), {
      onSuccess: () => {
        setOpen(false);
        setQuestion(null);
        onSaved();
      },
      onRefused: ({ code, error }) => {
        const asked = code === "MINORITY_TO_CONFIRM";
        setQuestion(asked ? error : null);
        return asked;
      },
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) return;
        reset();
        setQuestion(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="self-start"
          leftIcon={<PencilLine aria-hidden="true" />}
        >
          Ressaisir l&apos;adresse et la naissance
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Ressaisir l'adresse et la naissance"
        description="Remplis tout, même ce qui n'a pas changé. L'adresse et la naissance saisies ici remplacent pour de bon celles de la fiche et du dossier. Le PDF signé ne change pas."
      >
        <form
          ref={form}
          noValidate
          autoComplete="off"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            send(false);
          }}
          onChange={() => {
            // The answer would be about another date.
            setQuestion(null);
          }}
        >
          {FIELDS.map(({ name, label, wide, optional }) => (
            <Field
              key={name}
              label={label}
              htmlFor={`re-${name}`}
              error={errorOf(name)}
              required={!optional}
              {...(name === "birthDepartment" && {
                hint: "Obligatoire pour une naissance en France.",
              })}
              {...(wide && { className: "sm:col-span-2" })}
            >
              <Input
                id={`re-${name}`}
                name={name}
                type={name === "birthDate" ? "date" : "text"}
                autoComplete="off"
                {...((name === "birthCountry" || name === "country") && { defaultValue: "France" })}
              />
            </Field>
          ))}
          <div className="flex flex-col gap-3 sm:col-span-2">
            <FormMessage feedback={feedback} />
            {question ? (
              <div
                ref={ask}
                role="group"
                aria-labelledby="re-question"
                aria-describedby="re-question-text"
                tabIndex={-1}
                className="flex flex-col gap-2 rounded-inner bg-warn-soft p-3 text-warn-ink focus-ring"
              >
                <p id="re-question" className="text-body font-semibold">
                  Cette date est-elle la bonne ?
                </p>
                <p id="re-question-text" className="text-body">
                  {question}
                </p>
                <div className="mt-1 flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      setQuestion(null);
                      document.getElementById("re-birthDate")?.focus();
                    }}
                  >
                    Corriger la date
                  </Button>
                  <Button
                    loading={pending}
                    onClick={() => {
                      send(true);
                    }}
                  >
                    Oui, enregistrer
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="ghost">
                    Annuler
                  </Button>
                </DialogClose>
                <Button type="submit" loading={pending}>
                  Enregistrer
                </Button>
              </div>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
