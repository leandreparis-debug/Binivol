import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of « À inscrire ». */
export default async function WaitingPage() {
  await requirePageAccess("trainingSession.manage");
  redirect(OLD_ADDRESSES["/formations/attente"]());
}
