import { forbidden, redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requireActor } from "@/server/auth/actor";
import { canSeeAlerts, parseAlertFilters } from "@/server/services/alerts";

/** Former page of the alerts, « À corriger » on Ma liste (links in e-mails). */
export default async function OldAlertsPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!canSeeAlerts(await requireActor())) forbidden();
  redirect(OLD_ADDRESSES["/alertes"](await searchParams, parseAlertFilters));
}
