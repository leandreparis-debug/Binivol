import { redirect } from "next/navigation";
import { requirePageAccess } from "@/server/auth/page";

/** Former page of the reminders: they are in the bell. */
export default async function OldRemindersPage() {
  await requirePageAccess("notification.readOwn");
  redirect("/");
}
