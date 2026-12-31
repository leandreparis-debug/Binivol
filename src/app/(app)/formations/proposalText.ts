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
  /** Never passed, to do again, or passed for good. */
  state: "NEVER" | "AGAIN" | "VALID";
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
  if (needs.some((n) => n.state === "VALID")) return `La ${training} vous est proposée.`;
  const again = needs.filter((n) => n.state === "AGAIN").length;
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

/** The longest link Windows hands over; the other systems take much more. */
const MAILTO_MAX = { windows: 1900, other: 8000 };

/**
 * Opens a new message, everybody in blind copy. When the link would be too
 * long, `paste` says what is left out, to copy and paste by hand.
 */
export function proposalMailto(
  emails: readonly string[],
  { subject, body }: { subject: string; body: string },
  userAgent = "",
): { href: string; paste: "people" | "message" | null } {
  const max = /windows/i.test(userAgent) ? MAILTO_MAX.windows : MAILTO_MAX.other;
  const title = `subject=${encodeURIComponent(subject)}`;
  const text = `${title}&body=${encodeURIComponent(body.replaceAll("\n", "\r\n"))}`;
  const people = emails.map((e) => encodeURIComponent(e).replace("%40", "@")).join(",");
  const full = `mailto:?bcc=${people}&${text}`;
  if (full.length <= max) return { href: full, paste: null };
  const alone = `mailto:?${text}`;
  return alone.length <= max
    ? { href: alone, paste: "people" }
    : { href: `mailto:?${title}`, paste: "message" };
}
