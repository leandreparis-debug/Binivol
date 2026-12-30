import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of « Projets ». */
export default async function OldProjectsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("todo.read");
  redirect(OLD_ADDRESSES["/a-faire/projets"](await searchParams));
}
