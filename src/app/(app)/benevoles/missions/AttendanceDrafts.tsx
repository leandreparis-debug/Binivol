"use client";

import { createContext, useContext, useState } from "react";
import type { MissionAttendanceState, MissionRole } from "@/generated/prisma/enums";
import type { AttendanceLine } from "@/server/services/missions";

/** What the responsible chose for one person, and the line as it was at that moment. */
export interface AttendanceDraft {
  loaded: AttendanceLine;
  state?: MissionAttendanceState;
  role?: MissionRole;
  /** Text typed. */
  hours?: string;
}

/** The choices not saved yet of one mission, by line. */
export type AttendanceDrafts = Partial<Record<string, AttendanceDraft>>;

const DraftsContext = createContext<Map<string, AttendanceDrafts> | null>(null);

/**
 * Keeps the choices of `AttendanceForm`, by mission, while the user goes to
 * another page and back. In memory only, and held by the layout of the
 * signed-in pages: signing out removes the layout, and the choices with it.
 */
export function AttendanceDraftsProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(() => new Map<string, AttendanceDrafts>());
  return <DraftsContext value={store}>{children}</DraftsContext>;
}

export function useAttendanceDrafts() {
  const store = useContext(DraftsContext);
  if (!store) throw new Error("AttendanceForm needs an AttendanceDraftsProvider above it");
  return store;
}

/**
 * The choices still valid on fresh lines: those whose line has the same state,
 * role and hours as when they were made. The others would be refused, or would
 * write over somebody else; so would « Présent » for somebody who cannot be.
 */
export function validDrafts(drafts: AttendanceDrafts, lines: AttendanceLine[]): AttendanceDrafts {
  const valid: AttendanceDrafts = {};
  for (const line of lines) {
    const draft = drafts[line.id];
    if (!draft) continue;
    const { loaded } = draft;
    const same =
      loaded.state === line.state && loaded.role === line.role && loaded.minutes === line.minutes;
    const impossible = draft.state === "PRESENT" && line.state !== "PRESENT" && !line.canBePresent;
    if (same && !impossible) valid[line.id] = { ...draft, loaded: line };
  }
  return valid;
}
