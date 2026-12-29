import { redirect } from "next/navigation";
import { matrixRedirect, type RawParams } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";

/** Former address of the table of « Compétences »: bookmarks and links of e-mails. */
export default async function MatrixPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  await requirePageAccess("training.read");
  redirect(matrixRedirect(await searchParams));
}
