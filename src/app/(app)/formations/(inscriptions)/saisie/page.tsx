import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of « Saisie de groupe »: people are now registered from a date. */
export default async function GroupEntryPage() {
  await requirePageAccess("trainingSession.manage");
  redirect(OLD_ADDRESSES["/formations/saisie"]());
}
