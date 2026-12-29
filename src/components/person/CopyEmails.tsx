"use client";

import { useState } from "react";
import { ClipboardCopy } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { copyToClipboard } from "@/components/ui/CopyField";

/** « Copier les e-mails » of a list of people, separated by `;`. */
export function CopyEmails({
  emails,
  variant = "outline",
}: {
  emails: readonly string[];
  variant?: ButtonProps["variant"];
}) {
  const text = emails.join(";");
  // The addresses copied: another list has not been copied yet.
  const [last, setLast] = useState<{ text: string; ok: boolean } | null>(null);
  const plural = emails.length > 1 ? "s" : "";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant={variant}
        leftIcon={<ClipboardCopy aria-hidden="true" className="size-4" />}
        disabled={emails.length === 0}
        onClick={() => {
          void copyToClipboard(text).then((ok) => {
            setLast({ text, ok });
          });
        }}
      >
        Copier les e-mails
      </Button>
      <p role="status" className="text-small">
        {last?.text === text &&
          (last.ok
            ? `${String(emails.length)} e-mail${plural} copié${plural}.`
            : "La copie est bloquée ici. Ouvre une fiche pour copier son adresse.")}
      </p>
    </div>
  );
}
