"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { Card, CardTitle } from "@/components/ui/Card";

/** Same limit as the `md` breakpoint. */
const PHONE = "(width < 48rem)";

/**
 * A card with a title that folds: open on a computer, folded on a phone. It is
 * sent open, so that everything can be read before (or without) the script.
 */
export function PhoneFold({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const phone = window.matchMedia(PHONE);
    const apply = () => {
      if (details.current) details.current.open = !phone.matches;
    };
    apply();
    phone.addEventListener("change", apply);
    return () => {
      phone.removeEventListener("change", apply);
    };
  }, []);
  return (
    <section aria-labelledby={id} className="min-w-0">
      <Card>
        <details ref={details} open className="group/fold">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-inner focus-ring [&::-webkit-details-marker]:hidden">
            <CardTitle id={id}>{title}</CardTitle>
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 transition-transform group-open/fold:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <div className="mt-3 flex flex-col gap-5">{children}</div>
        </details>
      </Card>
    </section>
  );
}
