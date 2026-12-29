import { isDemoLoginEnabled } from "@/lib/env";
import type { DbOrTx } from "../db";
import { openMail } from "../mail";
import { authorize } from "../policy/can";
import type { Actor } from "../policy/types";

/** An attachment of a logged e-mail: its name and size only. */
export interface MailAttachmentInfo {
  filename: string;
  size: number;
}

export interface OutboundMailView {
  id: string;
  to: string;
  subject: string;
  text: string | null;
  attachments: MailAttachmentInfo[];
  createdAt: Date;
  createdBy: string | null;
}

/**
 * A personal link (dossier, invitation, new password) carries its token after
 * the `#` (`dossierLinkUrl`, `accessLinkUrl`): whoever reads it can act as
 * somebody else.
 */
const PERSONAL_LINK = /https?:\/\/[^\s<>"#]*#[^\s<>"]*/g;

/**
 * The e-mails kept by the `log` driver (`mail.log.read`), newest first,
 * decrypted for display. Each call is written to the access log. Outside the
 * demo mode, personal links are hidden. With `smtp`, nothing is kept.
 *
 * @throws {ForbiddenError}
 */
export async function listOutboundMails(
  db: DbOrTx,
  actor: Actor,
  { limit = 50, demo = isDemoLoginEnabled() }: { limit?: number; demo?: boolean } = {},
): Promise<OutboundMailView[]> {
  authorize(actor, "mail.log.read");
  const rows = await db.outboundMail.findMany({ orderBy: { createdAt: "desc" }, take: limit });
  const authorIds = [...new Set(rows.map((r) => r.createdById).filter((v) => v !== null))];
  const authors = new Map(
    (
      await db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  const textOf = (payload: string) => {
    const text = openMail(payload)?.text ?? null;
    return demo || text === null ? text : text.replace(PERSONAL_LINK, "lien masqué");
  };
  const mails = rows.map((r) => ({
    id: r.id,
    to: r.to,
    subject: r.subject,
    text: textOf(r.payload),
    attachments: Array.isArray(r.attachments)
      ? (r.attachments as { filename?: unknown; size?: unknown }[]).map((a) => ({
          filename: typeof a.filename === "string" ? a.filename : "",
          size: typeof a.size === "number" ? a.size : 0,
        }))
      : [],
    createdAt: r.createdAt,
    createdBy: r.createdById ? (authors.get(r.createdById) ?? null) : null,
  }));
  await db.accessLog.create({
    data: {
      userId: actor.userId,
      scope: "SENSITIVE_VIEW",
      context: `courriels:${String(mails.length)} messages`,
    },
  });
  return mails;
}
