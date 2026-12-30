import { getDb } from "@/server/db";
import { candidateSession } from "@/server/dossier/current";
import {
  enclosureDocument,
  isEnclosureKey,
  isTemplateKey,
  previewDocument,
} from "@/server/dossier/signing";
import { DomainError } from "@/server/errors";
import { defineRoute } from "@/server/route";

/**
 * Preview of a document before signature (dossier cookie, dossier sent and
 * not signed yet): generated on the fly, marked « Aperçu », never stored. The
 * règlement and the code de conduite, the same for everybody, stay open to the
 * same cookie once the dossier is signed (last screen).
 */
export const GET = defineRoute<{ params: Promise<{ document: string }> }>(
  "dossier/apercu/[document]",
  async (_request, { params }) => {
    const { document } = await params;
    if (!isEnclosureKey(document) && !isTemplateKey(document))
      return new Response("Document inconnu.", { status: 404 });
    const session = await candidateSession(getDb());
    const open =
      session.state === "signing"
        ? () =>
            isEnclosureKey(document)
              ? enclosureDocument(document)
              : previewDocument(getDb(), session.context.submissionId, document)
        : session.state === "submitted" && isEnclosureKey(document)
          ? () => enclosureDocument(document)
          : null;
    if (!open) {
      return new Response("Ce lien n'est plus valable. Contacte l'unité locale.", { status: 403 });
    }
    try {
      const preview = await open();
      return new Response(Buffer.from(preview.bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": preview.disposition,
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    } catch (error) {
      if (error instanceof DomainError) return new Response(error.message, { status: 503 });
      throw error;
    }
  },
);
