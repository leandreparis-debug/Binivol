import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former « Trouver »: the directory, with the same skills. */
export default async function FindPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("training.read");
  redirect(OLD_ADDRESSES["/formations/trouver"](await searchParams));
}
