import { redirect } from "next/navigation";
import type { RawParams } from "@/lib/directoryFilters";
import { requirePageAccess } from "@/server/auth/page";
import { oldCandidatesHref } from "../parcours/candidats/query";

/** The old address of the candidates: bookmarks, stored notifications and e-mails. */
export default async function OldCandidatesPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  await requirePageAccess("candidacy.manage");
  redirect(oldCandidatesHref(await searchParams));
}
