import { redirect } from "next/navigation";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import type { Query } from "@/lib/todayAddresses";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of the table of « Compétences »: bookmarks and links of e-mails. */
export default async function MatrixPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageAccess("training.read");
  redirect(OLD_ADDRESSES["/formations/matrice"](await searchParams));
}
