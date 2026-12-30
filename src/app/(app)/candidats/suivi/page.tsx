import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of « Suivi ». */
export default async function OldFollowUpPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("followUp.manage");
  redirect(OLD_ADDRESSES["/candidats/suivi"](await searchParams));
}
