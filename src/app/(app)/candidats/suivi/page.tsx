import { redirect } from "next/navigation";
import { followUpRedirect, type RawParams } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of « Suivi ». */
export default async function OldFollowUpPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  await requirePageAccess("followUp.manage");
  redirect(followUpRedirect(await searchParams));
}
