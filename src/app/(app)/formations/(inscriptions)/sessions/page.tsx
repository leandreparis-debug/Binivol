import { redirect } from "next/navigation";
import { requirePageAccess } from "@/server/auth/page";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Old address of « Inscriptions ». */
export default async function OldSessionsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageAccess("trainingSession.manage");
  const recent = (await searchParams).inscriptions === "recentes";
  redirect(recent ? "/formations?inscriptions=recentes" : "/formations");
}
