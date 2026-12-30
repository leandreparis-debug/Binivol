"use client";

import { useSyncExternalStore } from "react";

/** Below 1024 px there is no room beside a list. */
const NARROW = "(max-width: 1023.98px)";

/** For a detail beside its list on a computer, in a window on a phone. The server says « wide ». */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(NARROW);
      media.addEventListener("change", changed);
      return () => {
        media.removeEventListener("change", changed);
      };
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}
