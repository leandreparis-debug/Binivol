import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Old address of « Inscriptions ». */
export default async function OldSessionsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("trainingSession.manage");
  redirect(OLD_ADDRESSES["/formations/sessions"](await searchParams));
}
