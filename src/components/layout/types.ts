import type { AllowedSection, SectionKey } from "./sections";

/** What the shell shows about the signed-in responsible (serialisable). */
export interface ShellUser {
  name: string;
  email: string;
  /** At least one line of /admin is allowed. */
  canAdmin: boolean;
}

export type SectionBadges = Partial<Record<SectionKey, number>>;

export interface ShellProps {
  user: ShellUser;
  /** The sections the policy allows, each with its first allowed page. */
  sections: AllowedSection[];
  unreadNotifications: number;
  /** Counts shown on the menu: urgent tasks (Aujourd'hui), late follow-ups (Parcours). */
  badges?: SectionBadges;
  /** The directory is allowed: the header offers the search. */
  canSearch: boolean;
}
