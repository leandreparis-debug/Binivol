import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of the candidates: bookmarks, stored notifications and e-mails. */
export default async function OldCandidatesPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  await requirePageAccess("candidacy.manage");
  redirect(OLD_ADDRESSES["/candidats"](await searchParams));
}
