import { Card, CardContent } from "@/components/ui/Card";

/**
 * What a refused dossier link (unknown, expired, revoked, used) or an expired
 * session says: it never says which.
 */
export function InvalidLinkText() {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-title text-ink">Ce lien n&apos;est plus valable.</h1>
      <p className="text-body text-ink-2">Contacte l&apos;unité locale.</p>
      <p className="text-small text-muted">
        Si ta session a expiré, rouvre le lien de ton dossier : tes réponses sont enregistrées. Si
        le lien ne fonctionne plus, l&apos;unité locale peut t&apos;en donner un nouveau.
      </p>
    </div>
  );
}

/** The same on a page of the dossier. */
export function InvalidLink() {
  return (
    <Card>
      <CardContent>
        <InvalidLinkText />
      </CardContent>
    </Card>
  );
}
