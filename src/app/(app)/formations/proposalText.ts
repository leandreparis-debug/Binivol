import { formatDayInWords } from "@/lib/dates";
import { periodInWords } from "./dateText";

/** The message that proposes dates of a training (ADR-104). Client-safe: written on screen, sent by hand. */

export interface ProposedDate {
  /** `AAAA-MM-JJ`. */
  day: string;
  /** Last day, when it lasts several; empty otherwise. */
  lastDay: string;
  /** `HH:MM`, or empty. */
  startTime: string;
  endTime: string;
  place: string;
}

/** Why somebody is written to. */
export interface ProposalNeed {
  /** She passed it once: it is to do again. */
  again: boolean;
  /** Last valid day, `AAAA-MM-JJ`, when it is still to come. */
  until: string | null;
}

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
const lowerFirst = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** « Formation ECG »; a name that begins with « Formation » is not told twice. */
export const trainingName = (name: string) =>
  /^formation /i.test(name) ? name : `Formation ${name}`;

/** « 9 h », « 13 h 30 » */
function hour(time: string): string {
  const [h = "", m = ""] = time.split(":");
  return `${String(Number(h))} h${m === "00" ? "" : ` ${m}`}`;
}

function hours({ startTime, endTime }: ProposedDate): string | null {
  if (startTime && endTime) return `de ${hour(startTime)} à ${hour(endTime)}`;
  if (startTime) return `à partir de ${hour(startTime)}`;
  return endTime ? `jusqu'à ${hour(endTime)}` : null;
}

function dateLine(date: ProposedDate, today: Date): string {
  const period = { startDate: utc(date.day), endDate: date.lastDay ? utc(date.lastDay) : null };
  const place = date.place.trim();
  return [lowerFirst(periodInWords(period, today)), hours(date), place && `lieu : ${place}`]
    .filter(Boolean)
    .join(", ");
}

/** What the people chosen have in common: never done, to do again, or some of each. */
function whyText(training: string, needs: readonly ProposalNeed[], today: Date): string {
  const again = needs.filter((n) => n.again).length;
  if (again === 0) return `Vous n'avez pas encore la ${training}.`;
  if (again < needs.length) return `La ${training} vous concerne : elle est à faire, ou à refaire.`;
  const until = needs[0]?.until;
  return until && needs.every((n) => n.until === until)
    ? `Votre ${training} est à refaire avant le ${formatDayInWords(utc(until), today)}.`
    : `Votre ${training} est à refaire.`;
}

export function proposalMessage(input: {
  /** How the training reads (`skillLabel`). */
  name: string;
  needs: readonly ProposalNeed[];
  dates: readonly ProposedDate[];
  /** `AAAA-MM-JJ`, or empty. */
  answerBy: string;
  author: string;
  today: Date;
}): { subject: string; body: string } {
  const { today } = input;
  const training = lowerFirst(trainingName(input.name));
  const dates = input.dates
    .filter((d) => d.day)
    .sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
  const one = dates.length === 1;
  const by = input.answerBy ? `, avant le ${formatDayInWords(utc(input.answerBy), today)}` : "";
  return {
    subject: `${trainingName(input.name)} : ${one ? "date proposée" : "dates proposées"}`,
    body: [
      input.needs.length === 1 ? "Bonjour," : "Bonjour à toutes et à tous,",
      "",
      `${whyText(training, input.needs, today)} ${one ? "Voici la prochaine date :" : "Voici les prochaines dates :"}`,
      ...dates.map((d) => `- ${dateLine(d, today)}`),
      "",
      one
        ? `Répondez à ce message pour dire si cette date vous convient${by}.`
        : `Répondez à ce message avec la ou les dates qui vous conviennent${by}.`,
      "",
      "Merci pour votre engagement,",
      input.author,
      "Croix-Rouge de Versailles",
    ].join("\n"),
  };
}

/** Beyond, some mail programs cut the address or open nothing. */
const MAILTO_MAX = 1900;

/**
 * Opens a new message, everybody in blind copy. Too long an address: without
 * them (`withPeople` false), they are pasted by hand.
 */
export function proposalMailto(
  emails: readonly string[],
  { subject, body }: { subject: string; body: string },
): { href: string; withPeople: boolean } {
  const text = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replaceAll("\n", "\r\n"))}`;
  const full = `mailto:?bcc=${emails.map(encodeURIComponent).join(",")}&${text}`;
  return full.length <= MAILTO_MAX
    ? { href: full, withPeople: true }
    : { href: `mailto:?${text}`, withPeople: false };
}
