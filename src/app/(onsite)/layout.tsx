import { PlainShell } from "@/components/layout/PlainShell";
import { requireActor } from "@/server/auth/actor";

/**
 * On-site mode: the candidate fills the dossier on the responsible's device.
 * No application navigation, no user menu: only the form and the way back.
 * The responsible's session stays the security (every action checks
 * `dossier.manage`).
 */
export default async function OnSiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireActor();
  return <PlainShell>{children}</PlainShell>;
}
