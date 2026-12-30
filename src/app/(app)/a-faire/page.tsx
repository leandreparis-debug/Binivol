import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of « Ma liste » (links in e-mails and stored notifications). */
export default async function OldTodoListPage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  redirect(OLD_ADDRESSES["/a-faire"](await searchParams, actor.userId));
}
