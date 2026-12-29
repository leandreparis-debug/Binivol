import { redirect } from "next/navigation";
import { projectRedirect, type Query } from "@/lib/todayAddresses";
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
  redirect(projectRedirect((await params).id, await searchParams));
}
