import { redirect } from "next/navigation";
import { confidedRedirect, type Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of « Confiées ». */
export default async function OldConfidedPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("todo.read");
  redirect(confidedRedirect(await searchParams));
}
