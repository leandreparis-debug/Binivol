import { redirect } from "next/navigation";
import { todoListRedirect, type Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of « Ma liste » (links in e-mails and stored notifications). */
export default async function OldTodoListPage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requirePageAccess("todo.read");
  redirect(todoListRedirect(await searchParams, actor.userId));
}
