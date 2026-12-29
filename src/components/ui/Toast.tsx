"use client";

import { useEffect } from "react";
import { cn } from "@/lib/cn";

export interface ToastProps {
  /** What just happened (« Tâche terminée »). Read out politely by screen readers. */
  message: string;
  /** Optional undo button (« Annuler »). */
  actionLabel?: string;
  onAction?: () => void;
  /** Called when the toast goes away (after `duration`, or after the action). */
  onClose: () => void;
  /** Milliseconds before it closes on its own. Default 5 000. */
  duration?: number;
  className?: string;
}

/**
 * A short confirmation at the bottom of the screen, above the floating
 * menu (under 1024 px), with an optional action (« Annuler », 5 s). Ink pill, white
 * text, white button; `role="status"` so it is announced without moving the focus.
 */
export function Toast({
  message,
  actionLabel,
  onAction,
  onClose,
  duration = 5000,
  className,
}: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, duration);
    return () => {
      window.clearTimeout(timer);
    };
  }, [onClose, duration]);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed inset-x-4 bottom-[calc(88px+env(safe-area-inset-bottom))] z-50 mx-auto flex min-h-12 max-w-md items-center justify-between gap-3 rounded-control bg-ink py-1 pr-1 pl-5 text-body text-white shadow-pop lg:bottom-6",
        className,
      )}
    >
      <span>{message}</span>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={() => {
            onAction();
            onClose();
          }}
          className="inline-flex min-h-11 shrink-0 press cursor-pointer items-center rounded-control bg-surface px-4 text-small font-semibold text-ink outline-none hover:bg-band focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
