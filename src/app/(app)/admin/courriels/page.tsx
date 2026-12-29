import type { Metadata } from "next";
import { Mail } from "lucide-react";
import { BackLink } from "@/components/layout/BackLink";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDateTime } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listOutboundMails } from "@/server/services/outboundMails";

export const metadata: Metadata = { title: "E-mails envoyés" };
export const dynamic = "force-dynamic";

/** Text with its http(s) links clickable. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
  return (
    <p className="text-small break-words whitespace-pre-line text-ink-2">
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} className="text-ink underline" data-testid="mail-link">
            {part}
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </p>
  );
}

/**
 * The e-mails kept by the `log` driver instead of being sent. Each opening is
 * written to the access log, and personal links are hidden outside the demo
 * mode (`listOutboundMails`). Hidden when the `smtp` driver sends for real.
 */
export default async function OutboundMailsPage() {
  const actor = await requirePageAccess("mail.log.read");
  const env = getEnv();
  const mails = env.MAIL_DRIVER === "log" ? await listOutboundMails(getDb(), actor) : [];
  return (
    <>
      <BackLink href="/admin">Retour à Administration</BackLink>
      <PageHeader
        title="E-mails envoyés"
        subtitle="Les e-mails que Binivole aurait envoyés : ils sont consignés ici au lieu de partir (MAIL_DRIVER=log)."
      />
      {env.MAIL_DRIVER !== "log" ? (
        <EmptyState
          icon={<Mail />}
          title="Les e-mails partent par SMTP"
          description="Rien n'est consigné ici quand MAIL_DRIVER=smtp."
        />
      ) : mails.length === 0 ? (
        <EmptyState
          icon={<Mail />}
          title="Aucun e-mail"
          description="Rien n'a encore été envoyé."
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {mails.map((mail) => (
            <li key={mail.id}>
              <Card>
                <CardContent className="flex flex-col gap-2">
                  <p className="text-small text-muted">
                    {formatDateTime(mail.createdAt)}
                    {mail.createdBy ? ` · par ${mail.createdBy}` : ""} · à {mail.to}
                  </p>
                  <h2 className="text-section text-ink">{mail.subject}</h2>
                  {mail.text === null ? (
                    <p className="text-small text-muted">
                      Contenu illisible (clé de chiffrement changée).
                    </p>
                  ) : (
                    <Linkified text={mail.text} />
                  )}
                  {mail.attachments.length > 0 && (
                    <div className="flex flex-col gap-1" data-testid="mail-attachments">
                      <p className="text-small font-medium text-ink">
                        Pièces jointes ({mail.attachments.length}), non conservées :
                      </p>
                      <ul className="flex flex-col gap-0.5">
                        {mail.attachments.map((a) => (
                          <li key={a.filename} className="text-small text-ink-2">
                            {a.filename} · {(a.size / 1024).toFixed(0)} Ko
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
