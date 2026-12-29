"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

export interface ScrollRegionProps {
  /** What scrolls (the caption of the table). */
  label: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Horizontal scroll area around a wide table. Only while its content overflows,
 * it is a named region that takes the focus, so the arrow keys scroll it.
 */
export function ScrollRegion({ label, className, children }: ScrollRegionProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    const measure = () => {
      setOverflows(area.scrollWidth > area.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    if (area.firstElementChild) observer.observe(area.firstElementChild);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={ref}
      className={cn("relative overflow-x-auto focus-ring", className)}
      {...(overflows && {
        role: "region",
        tabIndex: 0,
        "aria-label": `${label} (défilement au clavier)`,
      })}
    >
      {children}
    </div>
  );
}
