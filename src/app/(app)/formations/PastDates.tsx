"use client";

import { useState } from "react";

/**
 * The past dates, folded until one is chosen. They then stay unfolded: once
 * its window is closed, the row of the date takes the focus back.
 */
export function PastDates({
  count,
  holdsChosen,
  children,
}: {
  count: number;
  /** The date in the address is one of them. */
  holdsChosen: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(holdsChosen);
  const [held, setHeld] = useState(holdsChosen);
  if (held !== holdsChosen) {
    setHeld(holdsChosen);
    if (holdsChosen) setOpen(true);
  }
  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-inner text-small font-semibold text-ink underline underline-offset-4 focus-ring">
        {`Dates passées ou annulées (${String(count)})`}
      </summary>
      {children}
    </details>
  );
}
