import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { fieldErrorClasses } from "@/components/ui/Field";
import { StatusDot } from "@/components/ui/StatusDot";
import { daysBetween, formatDayInWords } from "@/lib/dates";
import type { TodayLine } from "@/server/today";
import { rowTitleClasses } from "./rowTitle";

export interface TodayRowProps {
  line: TodayLine;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  /** Where the title leads. */
  href: string;
  /** Being sent, or saved and about to leave the list. */
  busy: boolean;
  /** Why the last try was refused. */
  error: string | undefined;
  /** The button of the line, unless it is a link. */
  onAct: (button: HTMLButtonElement) => void;
  /** « Recharger », after a refusal. */
  onReload: () => void;
}

const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** How late it is, or which day of the week. Nothing for today: the title of the group says it. */
function When({ line, today }: Pick<TodayRowProps, "line" | "today">) {
  if (line.group === "overdue") {
    const days = daysBetween(dateOf(line.day), dateOf(today));
    return (
      <p className="flex">
        <StatusDot
          status="todo-late"
          label={`${String(days)} jour${days > 1 ? "s" : ""} de retard`}
        />
      </p>
    );
  }
  if (line.group === "today") return null;
  const words = formatDayInWords(dateOf(line.day), dateOf(today), { weekday: true });
  return (
    <p className="text-small text-ink">{`${words.charAt(0).toUpperCase()}${words.slice(1)}`}</p>
  );
}

/** One thing to do: who or what, why, when, and the one button that settles it. */
export function TodayRow({ line, today, href, busy, error, onAct, onReload }: TodayRowProps) {
  const { action, title } = line;
  // With the reason: the same person can have several lines.
  const name = `${action.label} : ${title}${line.reason && `, ${line.reason}`}`;
  const variant = line.group === "week" ? "soft" : "primary";
  // Above the floating menu when the focus comes to it.
  const className = "scroll-mb-28";
  return (
    <li data-testid="today-line" data-line-key={line.key} className="py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={href}
            scroll={line.kind !== "TODO"}
            data-testid="line-title"
            className={rowTitleClasses}
          >
            {title}
          </Link>
          {line.reason && <p className="text-small wrap-anywhere text-ink">{line.reason}</p>}
          <When line={line} today={today} />
        </div>
        {action.type === "link" ? (
          <Button asChild size="sm" variant={variant} className={className}>
            <Link href={action.href} aria-label={name} data-line-action="">
              {action.label}
            </Link>
          </Button>
        ) : (
          <Button
            size="sm"
            variant={variant}
            className={className}
            aria-label={name}
            data-line-action=""
            {...(action.type !== "todo" && { "aria-haspopup": "dialog" })}
            loading={busy}
            // Never disabled: the focus would be lost. The list ignores a second click.
            disabled={false}
            onClick={(event) => {
              onAct(event.currentTarget);
            }}
          >
            {action.label}
          </Button>
        )}
      </div>
      {error && (
        <div className="mt-2 flex flex-col items-start gap-2">
          <p role="alert" className={fieldErrorClasses}>
            {error}
          </p>
          <Button size="sm" variant="outline" onClick={onReload}>
            Recharger
          </Button>
        </div>
      )}
    </li>
  );
}
