import type { Metadata } from "next";
import Link from "next/link";
import { InvalidLinkText } from "@/components/dossier/InvalidLink";
import { CardShell } from "@/components/layout/CardShell";

export const metadata: Metadata = {
  title: "Lien non valable",
  robots: { index: false, follow: false },
};

/** Neutral page of a refused link (`/dossier/ouvrir` redirects here). */
export default function InvalidLinkPage() {
  return (
    <CardShell
      note={
        <>
          <p>Croix-Rouge française, unité locale de Versailles</p>
          <Link
            href="/confidentialite"
            className="inline-flex min-h-11 items-center rounded-control underline underline-offset-4 focus-ring"
          >
            Confidentialité et données personnelles
          </Link>
        </>
      }
    >
      <InvalidLinkText />
    </CardShell>
  );
}
