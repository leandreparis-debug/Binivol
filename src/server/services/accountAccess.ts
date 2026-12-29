import type { AccountTokenPurpose, Profile } from "@/generated/prisma/enums";
import { withAudit, type Actor as AuditActor } from "../audit";
import {
  ACCESS_LINK_TTL_HOURS,
  accessLinkUrl,
  hashAccessToken,
  looksLikeAccessToken,
  newAccessToken,
} from "../auth/credentials";
import { hashPassword, passwordProblem } from "../auth/password";
import type { DbOrTx, Tx } from "../db";
import { DomainError, translateDbError } from "../errors";
import { getMail, MailUnavailableError, type MailService } from "../mail";
import { accessLinkMail } from "../mail/templates";
import { dossierSettings } from "../settings";
import { assertUsernameFree, checkUsername, createAccount, type AccountRow } from "./accounts";

/**
 * Access links of responsible accounts (ADR-070): invitation (first access)
 * and new password, issued by a responsible (screen or `pnpm admin:grant`).
 *
 * - one token = 32 random bytes; only its SHA-256 is stored, never the token;
 * - single use and time-limited (`ACCESS_LINK_TTL_HOURS`); issuing a link
 *   revokes the previous unused links of the account;
 * - using it is atomic (conditional update): a link works once, even when two
 *   requests race; a refused password or identifier does not consume it;
 * - setting a password closes every session of the account;
 * - whoever issues a link sees it: when the account already has a password,
 *   its owner is told by the bell (never for one's own link);
 * - everything is audited, without token, hash or password.
 */

export interface IssuedLink {
  url: string;
  expiresAt: Date;
  purpose: AccountTokenPurpose;
  /** True when the link was also sent by e-mail (MAIL_DRIVER=smtp). */
  mailed: boolean;
  /** Why the e-mail could not be sent, when it was tried. */
  mailError?: string;
}

export interface LinkOptions {
  baseUrl: string;
  now?: Date;
  /** Sends the link by e-mail when the driver is `smtp` (default: the configured driver). */
  mail?: MailService | null;
}

/** Rings the bell of the account's owner. Neither the link nor its token is written. */
async function notifyOwner(tx: Tx, actor: AuditActor, userId: string, tokenId: string) {
  if (actor.userId === userId) return;
  // From the command line there is no person to name.
  const author = actor.userId ? actor.label : undefined;
  await tx.notification.create({
    data: {
      userId,
      title: author
        ? `${author} a créé un nouveau lien d'accès pour ton compte`
        : "Un nouveau lien d'accès a été créé pour ton compte",
      body: "Si tu ne l'as pas demandé, préviens les autres responsables.",
      dedupeKey: `ACCESS_LINK:${tokenId}`,
      createdById: actor.userId,
    },
  });
}

/**
 * Creates a new link for the account, revoking the previous unused ones: an
 * invitation while no password was chosen, a new-password link afterwards.
 * The current password keeps working until the link is used.
 */
export async function issueAccessLink(
  db: DbOrTx,
  actor: AuditActor,
  userId: string,
  options: LinkOptions,
): Promise<IssuedLink> {
  const now = options.now ?? new Date();
  const { token, tokenHash } = newAccessToken();
  const { user, purpose, expiresAt } = await withAudit(db, actor, async (tx, audit) => {
    // Before reading the account: waits for a link being used right now, so
    // that the password it sets is seen below.
    const revoked = await tx.accountToken.updateMany({
      where: { userId, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    const found = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, active: true, passwordChangedAt: true },
    });
    if (!found) throw new DomainError("ACCOUNT_NOT_FOUND", "Compte introuvable.");
    if (!found.active) {
      throw new DomainError("ACCOUNT_INACTIVE", "Réactive d'abord ce compte.");
    }
    const purpose: AccountTokenPurpose = found.passwordChangedAt ? "RESET" : "INVITE";
    const expiresAt = new Date(now.getTime() + ACCESS_LINK_TTL_HOURS[purpose] * 3600 * 1000);
    const created = await tx.accountToken.create({
      data: { userId, purpose, tokenHash, expiresAt, createdAt: now, createdById: actor.userId },
      select: { id: true },
    });
    audit.created("AccountToken", created.id, {
      userId,
      purpose,
      tokenHash,
      expiresAt,
      revokedPrevious: revoked.count,
    });
    if (found.passwordChangedAt) await notifyOwner(tx, actor, userId, created.id);
    return { user: found, purpose, expiresAt };
  });

  const url = accessLinkUrl(options.baseUrl, token);
  const mail = options.mail === undefined ? getMail(db, actor.userId) : options.mail;
  if (mail?.driver !== "smtp") return { url, expiresAt, purpose, mailed: false };
  try {
    const { ulName } = await dossierSettings(db);
    await mail.send({
      to: user.email,
      ...accessLinkMail({ name: user.name, url, ulName, purpose, expiresAt }),
    });
    return { url, expiresAt, purpose, mailed: true };
  } catch (error) {
    if (error instanceof MailUnavailableError) {
      return { url, expiresAt, purpose, mailed: false, mailError: error.message };
    }
    throw error;
  }
}

/** Invites a responsible: the account (no password yet) and its invitation link. */
export async function inviteAccount(
  db: DbOrTx,
  actor: AuditActor,
  input: { email: string; name: string; profiles: Profile[]; username?: string | null },
  options: LinkOptions,
): Promise<{ account: AccountRow; link: IssuedLink }> {
  const account = await createAccount(db, actor, input);
  const link = await issueAccessLink(db, actor, account.id, options);
  return { account, link };
}

export type AccessLinkView =
  | {
      ok: true;
      purpose: AccountTokenPurpose;
      name: string;
      /** Fixed identifier, or null when the person chooses it. */
      username: string | null;
      expiresAt: Date;
    }
  | { ok: false };

async function findUsableLink(db: DbOrTx, token: string, now: Date) {
  if (!looksLikeAccessToken(token)) return null;
  const link = await db.accountToken.findUnique({
    where: { tokenHash: hashAccessToken(token) },
    select: {
      id: true,
      purpose: true,
      expiresAt: true,
      usedAt: true,
      revokedAt: true,
      user: { select: { id: true, name: true, username: true, active: true } },
    },
  });
  if (!link || link.usedAt || link.revokedAt || link.expiresAt <= now || !link.user.active) {
    return null;
  }
  return link;
}

/**
 * What the `/acces` page shows. Unknown, expired, used, revoked or for a
 * deactivated account: `{ ok: false }`, without saying which.
 */
export async function inspectAccessLink(
  db: DbOrTx,
  token: string,
  now: Date = new Date(),
): Promise<AccessLinkView> {
  const link = await findUsableLink(db, token, now);
  if (!link) return { ok: false };
  return {
    ok: true,
    purpose: link.purpose,
    name: link.user.name,
    username: link.user.username,
    expiresAt: link.expiresAt,
  };
}

export const INVALID_LINK_MESSAGE =
  "Ce lien n'est plus valable (déjà utilisé, expiré ou remplacé). Demandes-en un nouveau à un responsable.";

/**
 * Uses a link: sets the identifier (when not fixed) and the password, closes
 * the sessions of the account and consumes the link, in one transaction.
 * Returns the identifier to sign in with.
 */
export async function completeAccessLink(
  db: DbOrTx,
  input: { token: string; username?: string | null; password: string },
  now: Date = new Date(),
): Promise<{ username: string }> {
  const link = await findUsableLink(db, input.token, now);
  if (!link) throw new DomainError("INVALID_LINK", INVALID_LINK_MESSAGE);

  const username = link.user.username ?? checkUsername(input.username ?? "");
  const problem = passwordProblem(input.password, username);
  if (problem) throw new DomainError("WEAK_PASSWORD", problem);
  const passwordHash = await hashPassword(input.password);
  const userId = link.user.id;

  await withAudit(db, { userId, label: "Lien d'accès" }, async (tx, audit) => {
    // Atomic consumption: only one request can turn `usedAt` from null.
    const consumed = await tx.accountToken.updateMany({
      where: { id: link.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (consumed.count !== 1) throw new DomainError("INVALID_LINK", INVALID_LINK_MESSAGE);
    if (!link.user.username) await assertUsernameFree(tx, username);
    await tx.user.update({
      where: { id: userId },
      data: { username, passwordHash, passwordChangedAt: now, updatedById: userId },
    });
    // A new password signs the account out everywhere.
    await tx.session.deleteMany({ where: { userId } });
    if (!link.user.username) {
      audit.updated("User", userId, { username: null }, { username });
    }
    audit.log({
      action: "UPDATE",
      entity: "User",
      entityId: userId,
      field: "password",
      newValue: link.purpose === "INVITE" ? "défini (invitation)" : "changé (lien)",
    });
    audit.log({
      action: "UPDATE",
      entity: "AccountToken",
      entityId: link.id,
      field: "usedAt",
      newValue: now.toISOString(),
    });
  }).catch((error: unknown) => {
    throw translateDbError(error);
  });
  return { username };
}
