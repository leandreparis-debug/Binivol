"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useNarrow } from "@/lib/useNarrow";
import { dateLinkId } from "./dateLinkId";

interface PanelProps {
  /** Code of the training, and its name. */
  title: string;
  label?: string | undefined;
  children: React.ReactNode;
}

/**
 * The date beside the list on a computer, in a window on a phone, as in
 * « Compétences ». The server renders the first form, hidden on a narrow
 * screen until the window takes over.
 */
export function DatePanel({
  chosen,
  backHref,
  ...panel
}: PanelProps & {
  /** Key of the date in the address; null when the page shows the first one by itself. */
  chosen: string | null;
  /** The list, without the date. */
  backHref: string;
}) {
  const { title, label, children } = panel;
  if (useNarrow())
    // Nothing was asked: on a phone, the list comes first.
    return chosen && <DateWindow key={chosen} chosen={chosen} backHref={backHref} {...panel} />;
  return (
    // The same block whatever the date: the focus stays on it once the last result is entered.
    <section
      aria-labelledby="date-choisie"
      tabIndex={-1}
      data-focus-after=""
      className="sticky top-4 min-w-0 rounded-card focus-ring max-lg:hidden"
    >
      <Card className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
        <CardHeader className="mb-1">
          <CardTitle id="date-choisie" className="wrap-anywhere">
            {title} {label && <span className="block text-body font-normal">{label}</span>}
          </CardTitle>
        </CardHeader>
        {children}
      </Card>
    </section>
  );
}

function DateWindow({
  title,
  label,
  chosen,
  backHref,
  children,
}: PanelProps & { chosen: string; backHref: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        router.replace(backHref, { scroll: false });
      }}
    >
      <DialogContent
        title={title}
        description={label}
        {...(!label && { "aria-describedby": undefined })}
        onCloseAutoFocus={(event) => {
          // No trigger here: the focus goes back to the date in the list.
          event.preventDefault();
          document.getElementById(dateLinkId(chosen))?.focus();
        }}
      >
        <div tabIndex={-1} data-focus-after="" className="rounded-inner focus-ring">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
