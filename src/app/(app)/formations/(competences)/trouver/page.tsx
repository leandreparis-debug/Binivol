import { redirect } from "next/navigation";
import { findRedirect, type RawParams } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";

/** Former « Trouver »: the directory, with the same skills. */
export default async function FindPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  await requirePageAccess("training.read");
  redirect(findRedirect(await searchParams));
}
