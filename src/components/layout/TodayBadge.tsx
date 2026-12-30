"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { SectionBadges } from "./types";

/** « En retard », and when the server counted it (ms). Null: the count failed. */
export interface LateCount {
  late: number | null;
  at: number;
}

interface PageCount extends LateCount {
  /** « Ma liste » is the page on screen. */
  onScreen: boolean;
}

interface Badge {
  late: number | null;
  /** The page on screen gives its count; call the answer when it leaves. */
  show: (count: LateCount) => () => void;
}

const BadgeContext = createContext<Badge | null>(null);

/**
 * The badge of « Aujourd'hui ». The layout counts it, but Next keeps the layout
 * during a soft navigation: « Ma liste » gives its own count too, so that its
 * counter and the badge are never different. Elsewhere, the latest count wins.
 */
export function TodayBadgeProvider({
  layout,
  children,
}: {
  layout: LateCount;
  children: React.ReactNode;
}) {
  const [page, setPage] = useState<PageCount | null>(null);
  const show = useCallback((count: LateCount) => {
    setPage({ ...count, onScreen: true });
    return () => {
      setPage((now) => now && { ...now, onScreen: false });
    };
  }, []);
  const { late } = page && (page.onScreen || page.at > layout.at) ? page : layout;
  const badge = useMemo(() => ({ late, show }), [late, show]);
  return <BadgeContext value={badge}>{children}</BadgeContext>;
}

/** On « Ma liste »: its counter « En retard » is the badge. */
export function TodayBadge({ count, at }: { count: number; at: number }) {
  const show = useContext(BadgeContext)?.show;
  useEffect(() => show?.({ late: count, at }), [show, count, at]);
  return null;
}

/** The badges of a menu, with that of « Aujourd'hui ». */
export function useBadges(badges: SectionBadges = {}): SectionBadges {
  const today = useContext(BadgeContext);
  return today ? { ...badges, aujourdhui: today.late ?? 0 } : badges;
}
