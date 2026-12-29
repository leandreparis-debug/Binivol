"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { personHref } from "@/lib/personTabs";

/**
 * One dialog for a whole list, held outside the rows: when « Recharger » takes
 * the row away, the dialog and what was typed in it stay. `block` is the list,
 * which takes the focus when the row and its button are gone.
 */
export function useRowDialog<T extends { id: string }>(rows: readonly T[]) {
  const [opened, setOpened] = useState<T | null>(null);
  const [open, setOpen] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const saved = useRef(false);
  const openedId = useRef<string>(null);
  const fresh = rows.find((row) => row.id === opened?.id);
  return {
    block,
    /** The row as the page knows it now, or as it was when it was opened. */
    row: fresh ?? opened,
    gone: opened !== null && !fresh,
    open,
    setOpen,
    /** For the button of a row. */
    openRow: (row: T, from: HTMLButtonElement) => {
      button.current = from;
      saved.current = false;
      openedId.current = row.id;
      setOpened(row);
      setOpen(true);
    },
    /** A late answer never closes the dialog of another row, opened meanwhile. */
    closeSaved: (id: string) => {
      if (openedId.current !== id) return;
      saved.current = true;
      setOpen(false);
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (!saved.current && button.current?.isConnected) button.current.focus();
      // The list may be taller than the screen: the page stays where it is.
      else block.current?.focus({ preventScroll: true });
    },
  };
}

/** Way out when the row is gone. In a new tab: what was typed stays open behind. */
export function PersonPageLink({ personRef }: { personRef: string }) {
  return (
    <Link
      href={personHref(personRef, "suivi")}
      target="_blank"
      className="inline-flex min-h-11 items-center self-start rounded-inner text-body font-semibold text-ink underline underline-offset-4 focus-ring"
    >
      Ouvrir sa fiche
      <span className="sr-only"> (nouvel onglet)</span>
    </Link>
  );
}
