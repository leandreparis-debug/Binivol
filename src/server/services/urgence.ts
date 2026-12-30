import { createHash } from "node:crypto";
import { automationSettings } from "../automationSettings";
import type { DbOrTx } from "../db";
import { urgenceNoticeMail } from "../mail/automatedTexts";
import type { Actor } from "../policy/types";
import { sendAutomated, type SendOutcome } from "./automation";

/**
 * Prévenance du pôle Urgence (step 12): an e-mail as soon as a session of a
 * listed training (`URGENCE_NOTIFY_CODES`, TCAU by default) is validated or
 * registered, **one e-mail per group entry**, to `URGENCE_NOTIFY_RECIPIENTS`
 * (empty by default: nothing leaves). Called **after** the transaction: the
 * entry is kept whatever happens to the e-mail; a failure is recorded.
 */

export type UrgenceOutcome = SendOutcome | "NOT_LISTED" | "NO_RECIPIENT";

const personName = { firstName: true, lastName: true, usageName: true } as const;
type PersonName = Record<"firstName" | "lastName", string> & { usageName: string | null };

/** The name in use, never the birth name: these e-mails leave the unit. */
const inUse = (p: PersonName) => p.usageName ?? p.lastName;
const fullName = (p: PersonName) => `${p.firstName} ${inUse(p)}`;
const byName = (a: PersonName, b: PersonName) =>
  inUse(a).localeCompare(inUse(b), "fr") || a.firstName.localeCompare(b.firstName, "fr");

export async function notifyUrgence(
  db: DbOrTx,
  actor: Actor,
  input: {
    reference: { code: string; label: string };
    result: string;
    date: Date | null;
    recordIds: readonly string[];
  },
): Promise<UrgenceOutcome> {
  if (input.result !== "PASSED" && input.result !== "REGISTERED") return "NOT_LISTED";
  const settings = await automationSettings(db);
  if (!settings.urgenceNotifyCodes.includes(input.reference.code)) return "NOT_LISTED";
  if (settings.urgenceNotifyRecipients.length === 0) return "NO_RECIPIENT";
  const records = await db.trainingRecord.findMany({
    where: { id: { in: [...input.recordIds] } },
    select: { person: { select: personName } },
  });
  const people = records
    .map((r) => r.person)
    .sort(byName)
    .map(fullName);
  const text = urgenceNoticeMail({
    code: input.reference.code,
    label: input.reference.label,
    result: input.result,
    date: input.date,
    people,
    author: actor.name,
  });
  const key = createHash("sha256")
    .update([...input.recordIds].sort().join(","))
    .update(input.result)
    .digest("hex")
    .slice(0, 32);
  try {
    return await sendAutomated(db, {
      dedupeKey: `URGENCE_NOTICE:${key}`,
      kind: "URGENCE_NOTICE",
      messages: settings.urgenceNotifyRecipients.map((to) => ({ to, ...text })),
    });
  } catch {
    // Even the record of the failure failed: the entry itself is already saved.
    return "FAILED";
  }
}
