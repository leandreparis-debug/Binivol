import type { Metadata } from "next";
import { Confidential, LetterShell } from "@/components/layout/LetterShell";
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
    <LetterShell>
      <h1 className="text-title text-ink">Accès à Binivole</h1>
      <div className="mt-6">
        <AccessLinkForm />
      </div>
      <Confidential />
    </LetterShell>
  );
}
