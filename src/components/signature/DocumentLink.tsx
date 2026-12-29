import { FileText } from "lucide-react";

/** A PDF opened in a new tab: the signature in progress stays open. */
export function DocumentLink({ href, label, hint }: { href: string; label: string; hint: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className="flex min-h-11 items-center gap-2 rounded-inner bg-veil px-3 py-2 text-body text-ink focus-ring hover:bg-line"
    >
      <FileText className="size-5 shrink-0" aria-hidden="true" />
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-small text-muted">{hint}</span>
      </span>
    </a>
  );
}

const ENCLOSURES = [
  { key: "reglement", label: "Règlement du bénévolat" },
  { key: "conduite", label: "Code de conduite" },
];

/** The two texts that go with the charte: to read, not to sign. */
export function EnclosureLinks({ base }: { base: string }) {
  return (
    <section aria-labelledby="dossier-enclosures" className="flex w-full flex-col gap-2">
      <h3 id="dossier-enclosures" className="text-body font-semibold text-ink">
        À lire et à garder
      </h3>
      <ul className="flex flex-col gap-2">
        {ENCLOSURES.map(({ key, label }) => (
          <li key={key}>
            <DocumentLink href={`${base}${key}`} label={label} hint="Ouvrir (PDF)" />
          </li>
        ))}
      </ul>
    </section>
  );
}
