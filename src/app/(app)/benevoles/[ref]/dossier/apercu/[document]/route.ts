import { getActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import {
  enclosureDocument,
  isEnclosureKey,
  isTemplateKey,
  previewDocument,
  signatureStatus,
} from "@/server/dossier/signing";
import { DomainError } from "@/server/errors";
import { can } from "@/server/policy/can";
import { lookupPerson } from "@/server/services/personProfile";
import { defineRoute } from "@/server/route";

/**
 * Preview of a document of the person's sent dossier (`dossier.manage`):
 * generated on the fly, marked « Aperçu », never stored. Used on site and
 * before the countersignature. Also the règlement and the code de conduite,
 * as they are.
 */
export const GET = defineRoute<{ params: Promise<{ ref: string; document: string }> }>(
  "benevoles/[ref]/dossier/apercu/[document]",
  async (_request, { params }) => {
    const { ref, document } = await params;
    const enclosure = isEnclosureKey(document);
    if (!enclosure && !isTemplateKey(document))
      return new Response("Document inconnu.", { status: 404 });
    const actor = await getActor();
    if (!actor) return new Response("Session expirée.", { status: 401 });
    const lookup = await lookupPerson(getDb(), actor, ref);
    if (lookup.status === "notFound") return new Response("Introuvable.", { status: 404 });
    if (
      lookup.status === "forbidden" ||
      !can(actor, "dossier.manage", { person: lookup.facts }).allowed
    ) {
      return new Response("Accès refusé.", { status: 403 });
    }
    const status = await signatureStatus(getDb(), lookup.personId);
    if (!status) return new Response("Aucun dossier envoyé.", { status: 404 });
    try {
      const preview = enclosure
        ? await enclosureDocument(document)
        : await previewDocument(getDb(), status.submissionId, document);
      return new Response(Buffer.from(preview.bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": preview.disposition,
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      // 409: an erased dossier has no preview any more, trying again changes nothing.
      if (error instanceof DomainError)
        return new Response(error.message, {
          status: error.code === "SIGNATURE_STATE" ? 409 : 503,
        });
      throw error;
    }
  },
);
