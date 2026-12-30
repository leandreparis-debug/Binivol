import { unstable_rethrow } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { allowedSections } from "@/components/layout/sections";
import type { LateCount } from "@/components/layout/TodayBadge";
import { getEnv } from "@/lib/env";
import { requireActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { canSeeAlerts } from "@/server/services/alerts";
import { overdueCandidacies } from "@/server/services/candidacies";
import { countUnreadNotifications } from "@/server/services/notifications";
import { todayForRequest } from "./(aujourdhui)/today";
import { AttendanceDraftsProvider } from "./benevoles/missions/AttendanceDrafts";
import { adminGroups } from "./admin/adminGroups";

/** The badge of « Aujourd'hui ». A failure hides it, and nothing else. */
async function lateToday(): Promise<LateCount> {
  try {
    const { counts, at } = await todayForRequest();
    return { late: counts.overdue, at };
  } catch (error) {
    unstable_rethrow(error);
    // The name only: a message may hold data.
    const name = error instanceof Error ? error.name : "inconnue";
    console.error(`[binivol] Pastille « Aujourd'hui » non calculée, erreur ${name}.`);
    return { late: null, at: Date.now() };
  }
}

/** Every page of the app requires a signed-in responsible (profiles re-read). */
export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const actor = await requireActor();
  const sections = allowedSections((access) =>
    access === "alerts" ? canSeeAlerts(actor) : canSome(actor, access),
  );
  const [unreadNotifications, overdue, today] = await Promise.all([
    countUnreadNotifications(getDb(), actor.userId),
    canSome(actor, "candidacy.manage") ? overdueCandidacies(getDb(), actor) : Promise.resolve(0),
    lateToday(),
  ]);
  return (
    <AppShell
      user={{
        name: actor.name,
        canAdmin: adminGroups(actor, getEnv().MAIL_DRIVER).length > 0,
      }}
      sections={sections}
      unreadNotifications={unreadNotifications}
      badges={{ parcours: overdue }}
      today={today}
      canSearch={canSome(actor, "person.directory.read")}
    >
      {/* By account: signed in as somebody else in a second tab, nothing is inherited. */}
      <AttendanceDraftsProvider key={actor.userId}>{children}</AttendanceDraftsProvider>
    </AppShell>
  );
}
