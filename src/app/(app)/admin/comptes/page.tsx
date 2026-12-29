import type { Metadata } from "next";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listAccounts, listUnheldFunctions } from "@/server/services/accounts";
import { AccountsManager } from "./AccountsManager";
import { UnheldFunctions } from "./UnheldFunctions";

export const metadata: Metadata = { title: "Comptes" };

/** Invitations, access links, functions, activation. Accounts are never deleted. */
export default async function AccountsPage() {
  const actor = await requirePageAccess("user.manage");
  const db = getDb();
  const [accounts, unheld] = await Promise.all([listAccounts(db), listUnheldFunctions(db)]);
  return (
    <>
      <BackLink href="/admin">Retour à Administration</BackLink>
      <PageHeader
        title="Comptes"
        subtitle="Les responsables qui peuvent se connecter à Binivole, et leurs fonctions."
      />
      <UnheldFunctions functions={unheld} />
      <AccountsManager
        currentUserId={actor.userId}
        accounts={accounts.map((a) => ({
          ...a,
          lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
        }))}
      />
    </>
  );
}
