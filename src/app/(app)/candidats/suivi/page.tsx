import { redirect } from "next/navigation";
import { requirePageAccess } from "@/server/auth/page";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The old address of « Suivi ». */
export default async function OldFollowUpPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageAccess("followUp.manage");
  const { responsable } = await searchParams;
  redirect(`/benevoles/suivi${responsable === "moi" ? "?responsable=moi" : ""}`);
}
