import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { PROFILE_LABELS } from "@/lib/labels";
import { requireActor } from "@/server/auth/actor";
import { PROFILE_ORDER } from "@/server/services/accounts";

export const metadata: Metadata = { title: "Mon compte" };

/** My account and my functions. The rights are the same for everybody. */
export default async function MyAccountPage() {
  const actor = await requireActor();
  const profiles = PROFILE_ORDER.filter((p) => actor.profiles.has(p));
  return (
    <>
      <PageHeader
        title="Mon compte"
        subtitle="Comme chaque responsable, tu peux tout voir et tout modifier."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Identité</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3">
              <div>
                <dt className="text-small text-muted">Nom</dt>
                <dd className="text-body text-ink">{actor.name}</dd>
              </div>
              <div>
                <dt className="text-small text-muted">Adresse e-mail</dt>
                <dd className="text-body break-all text-ink">{actor.email}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-col items-start gap-1">
            <CardTitle id="functions-title">Tes fonctions</CardTitle>
            <p className="text-small text-muted">
              Elles servent à répartir les alertes et les rappels.
            </p>
          </CardHeader>
          <CardContent>
            {profiles.length === 0 ? (
              <p className="text-body text-ink">Aucune fonction pour l&apos;instant.</p>
            ) : (
              <ul className="flex flex-col gap-2" aria-labelledby="functions-title">
                {profiles.map((profile) => (
                  <li key={profile} className="flex flex-wrap items-center gap-2">
                    <Chip tone="ink">{profile.replace("_", " ")}</Chip>
                    <span className="text-small text-muted">
                      {PROFILE_LABELS[profile].split(" · ")[1]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
