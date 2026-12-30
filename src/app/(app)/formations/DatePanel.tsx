"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useNarrow } from "@/lib/useNarrow";
import { dateKeys, focusDate, type Place } from "./dateFocus";
import { RegisterBoard } from "./RegisterBoard";

export interface ShownDate {
  /** Name of the date in the address: it stays when an imported day gets its page. */
  id: string;
  /** Its row in the list. */
  rowKey: string;
  /** Code of the training, and its name. */
  title: string;
  label?: string | undefined;
  /** This date in the address, to keep it there once something is done with it. */
  href: string;
}

/**
 * The date beside the list on a computer, in a window on a phone, as in
 * « Compétences ». The server renders the first form, hidden on a narrow
 * screen until the window takes over. Always on the page, even with no date to
 * show: it gives the focus to the list when a row or the date goes away.
 */
export function DatePanel({
  shown,
  chosen,
  backHref,
  children,
}: {
  shown: ShownDate | null;
  /** The date is in the address; false when the page shows the first one by itself. */
  chosen: boolean;
  /** The list, without the date. */
  backHref: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const narrow = useNarrow();
  const panel = useRef<HTMLElement>(null);
  /** The date shown, where it was in the list. */
  const place = useRef<(Place & { id: string }) | null>(null);
  /** Where the focus was last, among what may go away: a row, or the rest. */
  const held = useRef<Place | "date" | null>(null);
  /** The date opened by a row on a phone: « back » closes it. */
  const opened = useRef<string | null>(null);

  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof Element)) return;
      const key = target.closest<HTMLElement>("[data-date-key]")?.dataset.dateKey;
      held.current = key
        ? { key, order: dateKeys() }
        : panel.current?.contains(target) || target.closest("[role=dialog]")
          ? "date"
          : null;
    };
    const onPointer = () => {
      held.current = null;
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);
  useEffect(() => {
    const onClick = ({ target }: MouseEvent) => {
      const row = target instanceof Element && target.closest<HTMLElement>("[data-date-key]");
      if (row) opened.current = narrow ? (row.dataset.dateKey ?? null) : null;
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
    };
  }, [narrow]);
  // After each new list: what had the focus may be gone with it.
  useEffect(() => {
    const order = dateKeys();
    if (shown && order.includes(shown.rowKey))
      place.current = { id: shown.id, key: shown.rowKey, order };
    const last = held.current;
    if (!last || document.activeElement !== document.body) return;
    // A window keeps the focus by itself.
    if (document.querySelector("[role=dialog]")) return;
    if (last !== "date") focusDate(last);
    else if (panel.current) panel.current.focus({ preventScroll: true });
    else focusDate(place.current ?? { key: "", order: [] });
  });

  if (!shown) return null;
  const { id, title, label } = shown;
  const content = (
    <RegisterBoard key={id} reveal>
      {children}
    </RegisterBoard>
  );
  if (narrow)
    // Nothing was asked: on a phone, the list comes first.
    return (
      chosen && (
        <DateWindow
          key={id}
          title={title}
          label={label}
          onClose={() => {
            if (opened.current === id) {
              opened.current = null;
              router.back();
            } else router.replace(backHref, { scroll: false });
          }}
          onClosed={() => {
            focusDate(place.current?.id === id ? place.current : { key: shown.rowKey, order: [] });
          }}
        >
          {content}
        </DateWindow>
      )
    );
  return (
    // The same block whatever the date: the focus stays on it once the last result is entered.
    <section
      ref={panel}
      aria-labelledby="date-choisie"
      tabIndex={-1}
      data-focus-after=""
      className="sticky top-4 min-w-0 rounded-card focus-ring max-lg:hidden"
      onClickCapture={(event) => {
        // Shown without being chosen: acting on it chooses it, or the next date would take its place.
        if (!chosen && event.target instanceof Element && event.target.closest("button"))
          router.replace(shown.href, { scroll: false });
      }}
    >
      <Card className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
        <CardHeader className="mb-1">
          <CardTitle id="date-choisie" className="wrap-anywhere">
            {title} {label && <span className="block text-body font-normal">{label}</span>}
          </CardTitle>
        </CardHeader>
        <div className="flex flex-col gap-3">{content}</div>
      </Card>
    </section>
  );
}

function DateWindow({
  title,
  label,
  onClose,
  onClosed,
  children,
}: {
  title: string;
  label: string | undefined;
  onClose: () => void;
  /** The window is gone: the focus goes back to the list. */
  onClosed: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        onClose();
      }}
    >
      <DialogContent
        title={title}
        description={label}
        {...(!label && { "aria-describedby": undefined })}
        onCloseAutoFocus={(event) => {
          // No trigger here.
          event.preventDefault();
          onClosed();
        }}
      >
        <div
          tabIndex={-1}
          data-focus-after=""
          className="flex flex-col gap-3 rounded-inner focus-ring"
        >
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
