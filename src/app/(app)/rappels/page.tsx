import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former page of the reminders: they are in the bell. */
export default async function OldRemindersPage() {
  await requirePageAccess("notification.readOwn");
  redirect(OLD_ADDRESSES["/rappels"]());
}
