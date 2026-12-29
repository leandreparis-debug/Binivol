"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";

interface ConfirmProps {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}

/**
 * An action asked twice, with its consequence: used when it touches the work
 * of somebody else (delete her task, archive a project, remove a member).
 */
export function ConfirmButton({
  trigger,
  ...props
}: ConfirmProps & { trigger: React.ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <ConfirmContent {...props} onOpenChange={setOpen} />
    </Dialog>
  );
}

/**
 * The same question, opened by the caller (a form sent, a button that does
 * not always ask). Closed, the focus goes back to where it was.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  ...props
}: ConfirmProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const opener = useRef<Element | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ConfirmContent
        {...props}
        onOpenChange={onOpenChange}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement) opener.current.focus();
        }}
      />
    </Dialog>
  );
}

function ConfirmContent({
  confirmLabel,
  onConfirm,
  onOpenChange,
  ...content
}: ConfirmProps & { onOpenChange: (open: boolean) => void } & Pick<
    React.ComponentProps<typeof DialogContent>,
    "onOpenAutoFocus" | "onCloseAutoFocus"
  >) {
  return (
    <DialogContent {...content}>
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Annuler
          </Button>
        </DialogClose>
        <Button
          type="button"
          onClick={() => {
            onOpenChange(false);
            onConfirm();
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </DialogContent>
  );
}
