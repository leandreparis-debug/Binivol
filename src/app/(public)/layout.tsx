import Link from "next/link";
import { PlainShell } from "@/components/layout/PlainShell";

/** Public candidate flow (phone first): no navigation, no user. */
export default function PublicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <PlainShell
      footer={
        <footer className="flex flex-col items-center gap-1 px-5 py-6 text-center text-small text-muted">
          <span>Croix-Rouge française, unité locale de Versailles</span>
          <Link
            href="/confidentialite"
            // The dossier being filled stays open behind.
            target="_blank"
            className="inline-flex min-h-11 items-center rounded-control text-ink-2 underline underline-offset-4 focus-ring"
          >
            Confidentialité et données personnelles
            <span className="sr-only"> (nouvel onglet)</span>
          </Link>
        </footer>
      }
    >
      {children}
    </PlainShell>
  );
}
