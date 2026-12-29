import { redirect } from "next/navigation";
import { requirePageAccess } from "@/server/auth/page";

/** The old address of « À inscrire ». */
export default async function WaitingPage() {
  await requirePageAccess("trainingSession.manage");
  redirect("/formations/a-inscrire");
}
