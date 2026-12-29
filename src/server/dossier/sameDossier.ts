import { cookies } from "next/headers";
import type { Db } from "../db";
import { DomainError } from "../errors";
import { linkState } from "../services/dossiers";
import { DOSSIER_COOKIE, openDossierSession } from "./session";
import { latestDossierId } from "./store";

export const OTHER_DOSSIER_MESSAGE =
  "Un autre dossier est ouvert sur ce téléphone. Rouvre ton lien.";

/**
 * A phone holds one dossier cookie, but can show several dossiers (a parent
 * and two children): the page names the dossier it shows, and a write meant
 * for another one than the cookie's is refused.
 *
 * Called **before** the cookie is renewed: a renewed cookie renders the page
 * again, on the other dossier, and what is typed there would be lost. A
 * missing session or a closed link is left to `requireCandidate`.
 */
export async function refuseOtherDossier(db: Db, submissionId: string): Promise<void> {
  const session = openDossierSession((await cookies()).get(DOSSIER_COOKIE)?.value);
  if (!session) return;
  const link = await db.dossierLink.findUnique({ where: { id: session.linkId } });
  if (!link || !["active", "used"].includes(linkState(link))) return;
  if ((await latestDossierId(db, link.personId)) !== submissionId) {
    throw new DomainError("DOSSIER_SESSION_EXPIRED", OTHER_DOSSIER_MESSAGE);
  }
}
