"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Bell, CheckCheck, History } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { IconButton } from "@/components/ui/IconButton";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatDateTime } from "@/lib/dates";
import type { NotificationView } from "@/server/services/notifications";
import { HeaderMenuContent, HeaderMenuScrim } from "./HeaderMenu";
import { markAllReadAction, markReadAction, notificationsAction } from "./notificationActions";

/**
 * The bell of the header: unread count, and a panel with the latest reminders
 * (loaded when opened), their text and date, the older ones on demand, and
 * « Tout marquer comme lu ».
 */
export function BellMenu({ unread }: { unread: number }) {
  const router = useRouter();
  const [items, setItems] = useState<NotificationView[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const list = useRef<HTMLDivElement>(null);
  // Where to go on once the older ones are there: their button is gone.
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const badge = unread > 9 ? "9+" : String(unread);

  const load = (all: boolean) => {
    const known = items?.length ?? 0;
    startTransition(async () => {
      const result = await notificationsAction({ all }).catch(() => null);
      if (result?.ok) {
        setItems(result.data.items);
        setMore(result.data.more);
        setFailed(false);
        if (all) setResumeAt(Math.min(known, result.data.items.length - 1));
      } else setFailed(true);
    });
  };

  useEffect(() => {
    if (resumeAt === null) return;
    list.current?.querySelectorAll<HTMLElement>("[role=menuitem]")[resumeAt]?.focus();
    setResumeAt(null);
  }, [resumeAt]);

  const markRead = (n: NotificationView) => {
    if (n.read) return;
    setItems((now) => now?.map((i) => (i.id === n.id ? { ...i, read: true } : i)) ?? null);
    void markReadAction({ id: n.id });
  };

  return (
    <DropdownMenu
      // Non-modal: the page is not hidden from assistive technologies while it is open.
      modal={false}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) load(false);
      }}
    >
      <HeaderMenuScrim open={open} />
      <DropdownMenuTrigger asChild>
        <IconButton
          aria-label={`Notifications, ${String(unread)} non lue${unread > 1 ? "s" : ""}`}
          variant="surface"
          data-testid="bell"
          // One continuous white shape with its neighbours: the hover stays inside it.
          className="group hover:bg-surface focus-visible:z-10"
        >
          <span className="inline-flex size-9 items-center justify-center rounded-pill group-hover:bg-band">
            <Bell className="size-5" />
          </span>
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-pill bg-action px-1 text-[11px] font-semibold text-ink tabular-nums"
            >
              {badge}
            </span>
          )}
        </IconButton>
      </DropdownMenuTrigger>
      <HeaderMenuContent>
        <DropdownMenuLabel>
          {unread > 0
            ? `${String(unread)} rappel${unread > 1 ? "s" : ""} non lu${unread > 1 ? "s" : ""}`
            : "Aucun rappel non lu"}
        </DropdownMenuLabel>
        {failed && (
          <p role="alert" className="px-3 py-2 text-small text-danger-ink">
            Les rappels n&apos;ont pas pu être chargés.
          </p>
        )}
        {items === null && !failed && (
          <p className="px-3 py-2 text-small text-muted">{pending ? "Chargement…" : ""}</p>
        )}
        {items?.length === 0 && <p className="px-3 py-2 text-small text-muted">Aucun rappel.</p>}
        <div ref={list}>
          {items?.map((n) => (
            <Reminder key={n.id} reminder={n} onChosen={markRead} />
          ))}
        </div>
        {(more || unread > 0) && <DropdownMenuSeparator />}
        {more && (
          <DropdownMenuItem
            disabled={pending}
            onSelect={(event) => {
              event.preventDefault();
              load(true);
            }}
          >
            <History />
            Voir les plus anciens
          </DropdownMenuItem>
        )}
        {unread > 0 && (
          <DropdownMenuItem
            disabled={pending}
            onSelect={(event) => {
              event.preventDefault();
              startTransition(async () => {
                await markAllReadAction({});
                setItems((list) => list?.map((n) => ({ ...n, read: true })) ?? null);
                router.refresh();
              });
            }}
          >
            <CheckCheck />
            Tout marquer comme lu
          </DropdownMenuItem>
        )}
      </HeaderMenuContent>
    </DropdownMenu>
  );
}

/** One reminder: a link when it has an address, otherwise only something to read. */
function Reminder({
  reminder,
  onChosen,
}: {
  reminder: NotificationView;
  onChosen: (reminder: NotificationView) => void;
}) {
  const content = (
    <>
      <span className={reminder.read ? "text-small" : "text-small font-semibold"}>
        {reminder.title}
      </span>
      {reminder.body && <span className="text-small">{reminder.body}</span>}
      <span className="flex flex-wrap items-center gap-x-3 text-small">
        {formatDateTime(reminder.createdAt)}
        {!reminder.read && <StatusDot status="notif-unread" />}
      </span>
    </>
  );
  const className = "flex-col items-start gap-0.5 rounded-inner py-2 text-ink";
  return reminder.href ? (
    <DropdownMenuItem asChild className={className}>
      <Link
        href={reminder.href}
        onClick={() => {
          onChosen(reminder);
        }}
      >
        {content}
      </Link>
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem
      className={className}
      onSelect={(event) => {
        event.preventDefault();
        onChosen(reminder);
      }}
    >
      {content}
    </DropdownMenuItem>
  );
}
