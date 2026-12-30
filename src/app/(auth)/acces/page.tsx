import type { Metadata } from "next";
import { CardShell } from "@/components/layout/CardShell";
import { AccessLinkForm } from "./AccessLinkForm";

export const metadata: Metadata = {
  title: "Accès à Binivole",
  robots: { index: false, follow: false },
};

/**
 * Invitation and new-password link `/acces#<token>` (ADR-070). The token is in
 * the fragment: the browser never sends it with this request. The form reads
 * it, clears it from the address and posts it to the actions.
 */
export default function AccessLinkPage() {
  return (
    <CardShell note="Données confidentielles (C3)">
      <h1 className="text-title text-ink">Accès à Binivole</h1>
      <div className="mt-6">
        <AccessLinkForm />
      </div>
    </CardShell>
  );
}
