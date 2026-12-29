"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Modal dialog (Radix): focus trapped, Escape closes, title and description
 * wired for screen readers. A centred card; on a phone, a sheet at the bottom
 * of the screen. Taller than the screen, it scrolls inside and its title and
 * close button stay in view.
 */
export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export interface DialogContentProps extends React.ComponentPropsWithoutRef<
  typeof RadixDialog.Content
> {
  title: string;
  description?: React.ReactNode;
}

export function DialogContent({
  title,
  description,
  className,
  children,
  ...props
}: DialogContentProps) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 z-50 bg-ink/40" />
      <RadixDialog.Content
        className={cn(
          "fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 scroll-pt-20 overflow-y-auto overscroll-contain rounded-panel bg-surface px-6 pb-6 text-ink shadow-pop focus-ring",
          "max-sm:top-auto max-sm:right-0 max-sm:bottom-0 max-sm:left-0 max-sm:h-auto max-sm:max-h-[90dvh] max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-sheet max-sm:rounded-b-none max-sm:px-5 max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))]",
          className,
        )}
        {...props}
      >
        <div className="sticky top-0 z-30 -mx-6 flex items-start justify-between gap-4 bg-surface px-6 pt-6 pb-2 max-sm:-mx-5 max-sm:px-5">
          <RadixDialog.Title className="text-section text-ink">{title}</RadixDialog.Title>
          <RadixDialog.Close
            className="-mt-2 -mr-2 inline-flex size-11 shrink-0 press items-center justify-center rounded-control text-ink focus-ring hover:bg-band"
            aria-label="Fermer"
          >
            <X className="size-5" aria-hidden="true" />
          </RadixDialog.Close>
        </div>
        {description && (
          <RadixDialog.Description className="text-body text-ink">
            {description}
          </RadixDialog.Description>
        )}
        <div className="mt-4">{children}</div>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
