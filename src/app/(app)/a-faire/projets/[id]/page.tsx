import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of a project (links in stored notifications). */
export default async function OldProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await requirePageAccess("todo.read");
  redirect(OLD_ADDRESSES["/a-faire/projets/[id]"](await searchParams, (await params).id));
}
