import { redirect } from "next/navigation";
import { requirePageAccess } from "@/server/auth/page";

/** « Parcours » opens on the candidates. */
export default async function ParcoursPage() {
  await requirePageAccess("candidacy.manage");
  redirect("/parcours/candidats");
}
