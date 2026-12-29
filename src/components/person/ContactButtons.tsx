"use client";

import { useRef, useState } from "react";
import { Copy, Mail, Phone } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { copyToClipboard } from "@/components/ui/CopyField";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import { formatPhone, phoneHref } from "@/lib/phone";

/*
 * Phone or computer is decided in CSS by the main pointer (`pointer-coarse:`),
 * never by the width: both forms are rendered, one is not displayed.
 */
const ON_PHONE = "hidden pointer-coarse:inline-flex";
const ON_COMPUTER = "pointer-coarse:hidden";

type Kind = "phone" | "email";

const KINDS = {
  phone: { label: "Téléphone", copy: "Copier le numéro", icon: Phone },
  email: { label: "E-mail", copy: "Copier l'e-mail", icon: Mail },
} as const;

const shown = (kind: Kind, value: string) => (kind === "phone" ? formatPhone(value) : value);
const linkTo = (kind: Kind, value: string) =>
  kind === "phone" ? phoneHref(value) : `mailto:${value}`;

/** The value in very large type and its copy button. Mounted with the dialog: it starts afresh. */
function LargeValue({ kind, value }: { kind: Kind; value: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const valueRef = useRef<HTMLParagraphElement>(null);
  const text = shown(kind, value);
  return (
    <div className="flex flex-col items-start gap-5">
      <p
        ref={valueRef}
        className={cn(
          "max-w-full font-bold wrap-anywhere text-ink select-all",
          kind === "phone" ? "text-[clamp(28px,10vw,44px)] leading-tight" : "text-title",
        )}
      >
        {text}
      </p>
      <Button
        leftIcon={<Copy aria-hidden="true" />}
        onClick={() => {
          void copyToClipboard(text).then((ok) => {
            setState(ok ? "done" : "failed");
            // Selected for her: Ctrl+C or Cmd+C is enough.
            if (!ok && valueRef.current) {
              window.getSelection()?.selectAllChildren(valueRef.current);
            }
          });
        }}
      >
        {state === "done" ? "Copié" : KINDS[kind].copy}
      </Button>
      <p aria-live="polite" className={cn("text-body text-ink", state !== "failed" && "sr-only")}>
        {state === "done" && `${KINDS[kind].label} : copie faite.`}
        {state === "failed" && "La copie est bloquée ici. Sélectionne le texte, puis copie-le."}
      </p>
    </div>
  );
}

function LargeValueDialog({
  kind,
  value,
  title,
  description,
  children,
}: {
  kind: Kind;
  value: string;
  title: string;
  description?: string;
  /** The button that opens it. */
  children: React.ReactElement;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        title={title}
        description={description}
        // Radix warns when a dialog without a description does not say so.
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <LargeValue kind={kind} value={value} />
      </DialogContent>
    </Dialog>
  );
}

function ContactButton({ kind, name, value }: { kind: Kind; name: string; value: string }) {
  const { label, icon: Icon } = KINDS[kind];
  const icon = <Icon className="size-4 shrink-0" aria-hidden="true" />;
  return (
    <>
      <Button asChild variant="outline" className={ON_PHONE}>
        <a
          href={linkTo(kind, value)}
          aria-label={kind === "phone" ? `Appeler ${name}` : `Écrire à ${name}`}
        >
          {icon}
          {kind === "phone" ? "Appeler" : "Écrire"}
        </a>
      </Button>
      <LargeValueDialog kind={kind} value={value} title={label} description={name}>
        <Button
          variant="outline"
          className={ON_COMPUTER}
          leftIcon={icon}
          aria-label={`${label}, ${name}`}
        >
          {label}
        </Button>
      </LargeValueDialog>
    </>
  );
}

/**
 * Ways to reach a person. On a phone, « Appeler » and « Écrire » call and
 * write; on a computer, « Téléphone » and « E-mail » show the value in large
 * type, to read or copy. Nothing for a missing value.
 */
export function ContactButtons({
  name,
  phone,
  email,
}: {
  name: string;
  phone: string | null;
  email: string | null;
}) {
  if (!phone && !email) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {phone && <ContactButton kind="phone" name={name} value={phone} />}
      {email && <ContactButton kind="email" name={name} value={email} />}
    </div>
  );
}

const valueClasses =
  "min-h-11 max-w-full items-center rounded-inner text-left text-body text-ink underline underline-offset-4 focus-ring wrap-anywhere";

/** One line of « Coordonnées », inside a `<dl>`: the value itself calls, writes or opens large. */
export function ContactValue({
  kind,
  label,
  value,
}: {
  kind: "phone" | "email";
  label: string;
  value: string;
}) {
  const text = shown(kind, value);
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-small text-muted">{label}</dt>
      <dd>
        <a href={linkTo(kind, value)} className={cn(valueClasses, ON_PHONE)}>
          {text}
        </a>
        <LargeValueDialog kind={kind} value={value} title={label}>
          <button
            type="button"
            className={cn(valueClasses, "inline-flex cursor-pointer", ON_COMPUTER)}
          >
            {text}
          </button>
        </LargeValueDialog>
      </dd>
    </div>
  );
}
