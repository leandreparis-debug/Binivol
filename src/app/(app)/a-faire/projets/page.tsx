import { redirect } from "next/navigation";
import { projectRedirect, type Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of « Projets ». */
export default async function OldProjectsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("todo.read");
  redirect(projectRedirect(null, await searchParams));
}
