"use client";

import { createContext, useContext, useState } from "react";
import type { MissionAttendanceState, MissionRole } from "@/generated/prisma/enums";
import type { AttendanceLine } from "@/server/services/missions";
import type { TypedHours } from "./HoursFields";

/** « Bénévole », « Stagiaire », or a volunteer with a precise role (`PreciseRole.id`). */
export interface RoleChoice {
  role: MissionRole;
  roleReferenceId: string | null;
}

/** What the responsible chose for one person, and the line as it was at that moment. */
export interface AttendanceDraft {
  loaded: AttendanceLine;
  state?: MissionAttendanceState;
  role?: RoleChoice;
  /** Both hours, as typed. */
  hours?: TypedHours;
  /** The length noted before goes: the time of the mission counts for her. */
  asMission?: boolean;
}

/** The choices not saved yet of one mission, by line. */
export type AttendanceDrafts = Partial<Record<string, AttendanceDraft>>;

/** Somebody whose choice was dropped, the line having changed meanwhile. */
export interface LostChoice {
  id: string;
  name: string;
}

/** What is kept of one mission: the choices, and the people still to check. */
export interface KeptChoices {
  drafts: AttendanceDrafts;
  lost: LostChoice[];
}

const DraftsContext = createContext<Map<string, KeptChoices> | null>(null);

/**
 * Keeps the choices of `AttendanceForm`, by mission, while the user goes to
 * another page and back. In memory only, and held by the layout of the
 * signed-in pages: signing out removes the layout, and the choices with it.
 */
export function AttendanceDraftsProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(() => new Map<string, KeptChoices>());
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
 * A role she can no longer have is dropped alone, her other choices stay.
 * Before the day of the mission (moved meanwhile), only the role is kept.
 */
export function validDrafts(
  drafts: AttendanceDrafts,
  lines: AttendanceLine[],
  confirmable: boolean,
): AttendanceDrafts {
  const valid: AttendanceDrafts = {};
  for (const line of lines) {
    const found = drafts[line.id];
    if (!found) continue;
    const { role: chosen, ...others } = found;
    const { loaded } = found;
    const offered =
      !chosen?.roleReferenceId || line.roles.some((r) => r.id === chosen.roleReferenceId);
    const role = offered ? chosen : undefined;
    const draft: AttendanceDraft = role ? { ...others, role } : others;
    const same =
      loaded.state === line.state &&
      loaded.role === line.role &&
      loaded.precise?.id === line.precise?.id &&
      loaded.startTime === line.startTime &&
      loaded.endTime === line.endTime &&
      loaded.minutes === line.minutes;
    const impossible = draft.state === "PRESENT" && line.state !== "PRESENT" && !line.canBePresent;
    if (!same) continue;
    if (!confirmable) {
      if (role !== undefined) valid[line.id] = { loaded: line, role };
    } else if (!impossible) valid[line.id] = { ...draft, loaded: line };
  }
  return valid;
}
