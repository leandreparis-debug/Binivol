import { AppShell } from "@/components/layout/AppShell";
import { allowedSections } from "@/components/layout/sections";
import { toParisDay } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { requireActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { canSeeAlerts } from "@/server/services/alerts";
import { overdueCandidacies } from "@/server/services/candidacies";
import { countUnreadNotifications } from "@/server/services/notifications";
import { countUrgentTodos } from "@/server/services/todos";
import { AttendanceDraftsProvider } from "./benevoles/missions/AttendanceDrafts";
import { adminGroups } from "./admin/adminGroups";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Every page of the app requires a signed-in responsible (profiles re-read). */
export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const actor = await requireActor();
  const sections = allowedSections((access) =>
    access === "alerts" ? canSeeAlerts(actor) : canSome(actor, access),
  );
  const [unreadNotifications, overdue, lateTodos] = await Promise.all([
    countUnreadNotifications(getDb(), actor.userId),
    canSome(actor, "candidacy.manage") ? overdueCandidacies(getDb(), actor) : Promise.resolve(0),
    // Late only, as the badge says: due yesterday or before.
    countUrgentTodos(getDb(), actor.userId, new Date(toParisDay().getTime() - DAY_MS)),
  ]);
  return (
    <AppShell
      user={{
        name: actor.name,
        canAdmin: adminGroups(actor, getEnv().MAIL_DRIVER).length > 0,
      }}
      sections={sections}
      unreadNotifications={unreadNotifications}
      badges={{ aujourdhui: lateTodos, parcours: overdue }}
      canSearch={canSome(actor, "person.directory.read")}
    >
      {/* By account: signed in as somebody else in a second tab, nothing is inherited. */}
      <AttendanceDraftsProvider key={actor.userId}>{children}</AttendanceDraftsProvider>
    </AppShell>
  );
}
