"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { SectionTabs } from "@/components/ui/SectionTabs";
import { SECTIONS, sectionOf, type AllowedSection } from "./sections";

/**
 * Tabs of the open section, at the top of the page. Nothing when the section
 * has a single page or draws its own tabs, or outside the sections (/moi, /admin…).
 */
export function SectionNav({ sections }: { sections: AllowedSection[] }) {
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null);
  const key = sectionOf(pathname);
  const pages = sections.find((section) => section.key === key)?.pages ?? [];

  // On a phone the row scrolls sideways: bring the current tab into view, on
  // load and when the width changes (the screen turns), not when the keyboard or
  // the bars of the browser change the height. Only the row moves, never the page.
  useEffect(() => {
    const show = () => {
      const row = root.current?.querySelector("nav");
      const tab = row?.querySelector<HTMLElement>("[aria-current=page]");
      if (!row || !tab) return;
      const offset = tab.getBoundingClientRect().left - row.getBoundingClientRect().left;
      row.scrollLeft += offset - (row.clientWidth - tab.clientWidth) / 2;
    };
    show();
    let width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      show();
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [pathname]);

  if (pages.length < 2 || SECTIONS.some((s) => s.key === key && s.ownTabs)) return null;
  return (
    <div ref={root} className="mb-5">
      <SectionTabs items={pages} label="Dans cette rubrique" />
    </div>
  );
}
