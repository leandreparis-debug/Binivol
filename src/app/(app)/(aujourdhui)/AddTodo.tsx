"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Toast } from "@/components/ui/Toast";
import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { linkablePersonAction } from "./actions";
import { QuickAdd, type QuickAddProps } from "./QuickAdd";
import { useQuickAddDraft } from "./QuickAddDraft";

/** « Ajouter », beside the title of each page of tasks. */
export function AddTodoButton() {
  const { opener, setOpen } = useQuickAddDraft();
  return (
    <Button
      ref={opener}
      aria-haspopup="dialog"
      leftIcon={<Plus aria-hidden="true" className="size-5" />}
      onClick={() => {
        setOpen(true);
      }}
    >
      Ajouter
    </Button>
  );
}

/**
 * « Nouvelle tâche », once in the layout of the tasks. `?personne=P-00012` (from
 * a person page) opens it with the task linked to her. Closed, it keeps the
 * draft; sent, it closes and says where the task went.
 */
export function AddTodoDialog(props: Omit<QuickAddProps, "today" | "inputRef">) {
  const router = useRouter();
  const personRef = useSearchParams().get("personne");
  const inputRef = useRef<HTMLInputElement>(null);
  const { open, setOpen, opener, link, setPerson, announce, setAnnounce } = useQuickAddDraft();

  useEffect(() => {
    if (!personRef) return;
    setOpen(true);
    const found = linkablePersonAction({ ref: personRef }).then(
      (result) => (result.ok ? result.data : null),
      () => null,
    );
    link.current = found;
    void found.then((data) => {
      // Another person since, or the link removed.
      if (data && link.current === found) setPerson(data);
    });
  }, [personRef, setOpen, setPerson, link]);

  const closeToast = useCallback(() => {
    setAnnounce("");
  }, [setAnnounce]);

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Nouvelle tâche"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          // Closed, by the user or once sent: the address no longer asks for it.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
            const { pathname, search } = window.location;
            const query = new URLSearchParams(search);
            if (!query.has("personne")) return;
            query.delete("personne");
            const rest = query.toString();
            router.replace(rest ? `${pathname}?${rest}` : pathname, { scroll: false });
          }}
        >
          <QuickAdd {...props} today={isoDay(toParisDay())} inputRef={inputRef} />
        </DialogContent>
      </Dialog>
      {announce && !open && <Toast message={announce} onClose={closeToast} />}
    </>
  );
}
